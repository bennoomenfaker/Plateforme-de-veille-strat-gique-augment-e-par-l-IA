import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { EmailDispatchService } from './email-dispatch.service';
import { NotificationsService } from './notifications.service';

export type DigestFrequency = 'DAILY' | 'WEEKLY';

/**
 * Phase 4 Lot 5 : synthèses quotidienne/hebdomadaire.
 * Construites uniquement depuis les alertes réelles persistées sur la
 * période. Un utilisateur ne reçoit un digest que si :
 * - digestEnabled = true dans ses préférences ;
 * - frequency correspond à la synthèse (DAILY/WEEKLY) ;
 * - le projet fait partie de ses projets suivis (si liste non vide) ;
 * - il a au moins une alerte sur la période (jamais de digest vide inventé).
 * Chaque envoi est tracé dans DeliveryHistory via EmailDispatchService,
 * avec une dedup_key par période (pas de double envoi le même jour/semaine).
 */
@Injectable()
export class DigestService {
  private readonly logger = new Logger(DigestService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly emailDispatch: EmailDispatchService,
  ) {}

  periodStart(frequency: DigestFrequency, now = new Date()): Date {
    const days = frequency === 'DAILY' ? 1 : 7;
    return new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  }

  periodKey(frequency: DigestFrequency, now = new Date()): string {
    // Clé stable par période calendaire : YYYY-MM-DD (quotidien) ou semaine ISO.
    if (frequency === 'DAILY') return now.toISOString().slice(0, 10);
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const dayNum = (d.getUTCDay() + 6) % 7;
    d.setUTCDate(d.getUTCDate() - dayNum + 3);
    const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
    const week = 1 + Math.round(((d.getTime() - firstThursday.getTime()) / 86400000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
    return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
  }

  async buildDigest(projectId: string, frequency: DigestFrequency, now = new Date()) {
    const since = this.periodStart(frequency, now);
    const alerts: any[] = await (this.prisma as any).alert.findMany({
      where: { projectId, createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        message: true,
        title: true,
        severity: true,
        alert_type: true,
        status: true,
        createdAt: true,
      },
    });
    const bySeverity: Record<string, number> = {};
    const byType: Record<string, number> = {};
    for (const a of alerts) {
      bySeverity[a.severity ?? 'INFO'] = (bySeverity[a.severity ?? 'INFO'] ?? 0) + 1;
      byType[a.alert_type ?? 'UNKNOWN'] = (byType[a.alert_type ?? 'UNKNOWN'] ?? 0) + 1;
    }
    return {
      projectId,
      frequency,
      periodKey: this.periodKey(frequency, now),
      since: since.toISOString(),
      total: alerts.length,
      bySeverity,
      byType,
      alerts,
      empty: alerts.length === 0,
    };
  }

  async sendDigests(frequency: DigestFrequency, now = new Date()): Promise<{ sent: number; skipped: number; failed: number }> {
    let sent = 0;
    let skipped = 0;
    let failed = 0;
    const prefs: any[] = await (this.prisma as any).userNotificationPreference.findMany({
      where: { digestEnabled: true, frequency },
    });
    for (const pref of prefs) {
      try {
        const user: any = await this.prisma.user.findUnique({
          where: { id: pref.userId },
          select: { email: true },
        });
        if (!user?.email) {
          skipped++;
          continue;
        }
        const projectIds: string[] = Array.isArray(pref.projectIds) && pref.projectIds.length > 0
          ? pref.projectIds
          : (await this.prisma.project.findMany({
              where: { OR: [{ owner_user_id: pref.userId }, { organisation: { members: { some: { user_id: pref.userId, statut: 'ACTIF' } } } }] },
              select: { id: true },
            })).map((p: any) => p.id);

        for (const projectId of projectIds) {
          const digest = await this.buildDigest(projectId, frequency, now);
          if (digest.empty) {
            skipped++;
            continue;
          }
          const project: any = await this.prisma.project.findUnique({
            where: { id: projectId },
            select: { nom: true },
          });
          const lines = digest.alerts.slice(0, 10).map(
            (a: any) => `• [${a.severity ?? 'INFO'}] ${a.title ?? a.message} (${a.status})`,
          );
          const res = await this.emailDispatch.dispatchStrategicAlert({
            to: user.email,
            recipientId: pref.userId,
            projectName: project?.nom ?? 'Projet',
            projectId,
            alertId: digest.alerts[0].id,
            title: `Synthèse ${frequency === 'DAILY' ? 'quotidienne' : 'hebdomadaire'} — ${digest.total} alerte(s)`,
            alertType: 'DIGEST',
            severity: 'INFO',
            summary: lines.join('\n'),
            whyItMatters: `Période ${digest.since} → ${now.toISOString()} · par sévérité : ${JSON.stringify(digest.bySeverity)}`,
            dedupKey: `digest:${frequency}:${digest.periodKey}:${projectId}:${pref.userId}`,
          });
          if (res.status === 'SENT_TO_PROVIDER') sent++;
          else if (res.status === 'FAILED') failed++;
          else skipped++;
        }
      } catch (err) {
        failed++;
        this.logger.error(`Digest ${frequency} utilisateur ${pref.userId} échoué : ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    this.logger.log(`Digests ${frequency} : ${sent} envoyés, ${skipped} ignorés, ${failed} échecs`);
    return { sent, skipped, failed };
  }

  // Synthèse quotidienne à 07:00, hebdomadaire le lundi à 07:00.
  @Cron('0 7 * * *')
  async handleDailyDigests() {
    await this.sendDigests('DAILY');
  }

  @Cron('0 7 * * 1')
  async handleWeeklyDigests() {
    await this.sendDigests('WEEKLY');
  }
}
