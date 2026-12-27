import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from './notifications.service';

export interface StrategicAlertEmailInput {
  to: string;
  recipientId?: string;
  projectName: string;
  projectId: string;
  alertId: string;
  title: string;
  alertType?: string | null;
  severity?: string | null;
  hypotheses?: Array<{ content: string; axisName?: string | null }>;
  severityRationale?: string | null;
  whyWeakSignal?: string | null;
  summary?: string | null;
  whyItMatters?: string | null;
  evidenceCount?: number | null;
  sourceCount?: number | null;
  suggestedAction?: string | null;
  detectedAt?: string | null;
  dedupKey?: string | null;
}

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Phase 4 Lot 4 : diffusion e-mail détaillée et fiabilisée.
 * - Réutilise le MailService existant via un envoi bas niveau injecté
 *   (sendRaw) pour ne pas créer un second système SMTP.
 * - Respecte les préférences utilisateur (canal e-mail, sévérité, types,
 *   projets, fréquence/plages silencieuses via NotificationsService).
 * - Anti-doublon : une ligne DeliveryHistory SENT/FAILED par dedup_key ;
 *   un second envoi avec la même dedup_key déjà SENT est refusé.
 * - Traçabilité honnête : statut SENT_TO_PROVIDER (SMTP accepté), jamais
 *   « livré » — aucun accusé fournisseur n'est disponible.
 */
@Injectable()
export class EmailDispatchService {
  private readonly logger = new Logger(EmailDispatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    // Injection du transport existant (MailService.sendStrategicAlert).
    private readonly sendRaw: (mail: { to: string; subject: string; html: string; text: string }) => Promise<{ providerRef?: string }>,
  ) {}

  buildStrategicAlertEmail(input: StrategicAlertEmailInput): { subject: string; html: string; text: string } {
    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
    const link = `${frontendUrl}/projects/${input.projectId}`;
    const subject = `[VeilleAI] ${input.alertType ?? 'Alerte'} (${input.severity ?? 'INFO'}) — ${input.projectName}`;
    const rows: Array<[string, string]> = [
      ['Projet', input.projectName],
      ['Type', input.alertType ?? '—'],
      ['Sévérité', input.severity ?? '—'],
      ['Date de détection', input.detectedAt ?? new Date().toISOString()],
    ];
    if (input.hypotheses?.length) {
      rows.push([
        'Hypothèse(s) concernée(s)',
        input.hypotheses
          .map((h) => (h.axisName ? `${h.content} (axe : ${h.axisName})` : h.content))
          .join(' · '),
      ]);
    }
    if (input.evidenceCount != null) rows.push(['Preuves associées', String(input.evidenceCount)]);
    if (input.sourceCount != null) rows.push(['Sources distinctes', String(input.sourceCount)]);
    const htmlRows = rows
      .map(([k, v]) => `<tr><td style="padding:6px 12px;color:#736C85;font-size:13px;">${esc(k)}</td><td style="padding:6px 12px;color:#150A35;font-size:13px;font-weight:600;">${esc(v)}</td></tr>`)
      .join('');
    const html = `
      <div style="max-width:640px;margin:0 auto;font-family:system-ui,sans-serif;background:#F8F7FC;color:#150A35;border-radius:12px;overflow:hidden;border:1px solid #D0CED6;">
        <div style="background:linear-gradient(135deg,#A577FF 0%,#150A35 100%);padding:28px;">
          <h1 style="margin:0;font-size:20px;color:#fff;">${esc(input.title)}</h1>
          <p style="margin:6px 0 0;color:#EDE3FF;font-size:13px;">Alerte stratégique VeilleAI — ${esc(input.projectName)}</p>
        </div>
        <div style="padding:28px;">
          ${input.summary ? `<p style="font-size:14px;line-height:1.6;color:#443B5C;">${esc(input.summary)}</p>` : ''}
          ${input.severityRationale ? `<h2 style="font-size:15px;color:#150A35;margin-top:20px;">Pourquoi cette sévérité</h2><p style="font-size:14px;line-height:1.6;color:#443B5C;">${esc(input.severityRationale)}</p>` : ''}
          ${input.whyWeakSignal ? `<h2 style="font-size:15px;color:#150A35;margin-top:20px;">Pourquoi un signal faible</h2><p style="font-size:14px;line-height:1.6;color:#443B5C;">${esc(input.whyWeakSignal)}</p>` : ''}
          ${input.whyItMatters ? `<h2 style="font-size:15px;color:#150A35;margin-top:20px;">Pourquoi cette alerte compte</h2><p style="font-size:14px;line-height:1.6;color:#443B5C;">${esc(input.whyItMatters)}</p>` : ''}
          <table style="width:100%;border-collapse:collapse;background:#fff;border:1px solid #D0CED6;border-radius:8px;margin-top:16px;">${htmlRows}</table>
          ${input.suggestedAction ? `<h2 style="font-size:15px;color:#150A35;margin-top:20px;">Action recommandée</h2><p style="font-size:14px;line-height:1.6;color:#443B5C;">${esc(input.suggestedAction)}</p>` : ''}
          <div style="text-align:center;margin:24px 0;">
            <a href="${esc(link)}" style="display:inline-block;padding:12px 28px;background:#A577FF;color:#150A35;text-decoration:none;border-radius:8px;font-weight:700;font-size:14px;">Voir l'alerte dans VeilleAI</a>
          </div>
          <p style="font-size:12px;color:#736C85;">Si le bouton ne fonctionne pas : ${esc(link)}</p>
          <p style="font-size:12px;color:#736C85;">Cet e-mail a été envoyé à votre adresse uniquement. VeilleAI ne confirme pas la lecture de cet e-mail.</p>
        </div>
      </div>`;
    const textLines = [
      input.title,
      `Projet : ${input.projectName}`,
      ...(input.hypotheses?.length
        ? [
            `Hypothèse(s) concernée(s) : ${input.hypotheses
              .map((h) => (h.axisName ? `${h.content} (axe : ${h.axisName})` : h.content))
              .join(' · ')}`,
          ]
        : []),
      `Type : ${input.alertType ?? '—'} · Sévérité : ${input.severity ?? '—'}`,
      `Date de détection : ${input.detectedAt ?? new Date().toISOString()}`,
      input.summary ? `\n${input.summary}` : '',
      input.severityRationale ? `\nPourquoi cette sévérité : ${input.severityRationale}` : '',
      input.whyWeakSignal ? `\nPourquoi un signal faible : ${input.whyWeakSignal}` : '',
      input.whyItMatters ? `\nPourquoi cette alerte compte : ${input.whyItMatters}` : '',
      input.evidenceCount != null ? `Preuves associées : ${input.evidenceCount}` : '',
      input.sourceCount != null ? `Sources distinctes : ${input.sourceCount}` : '',
      input.suggestedAction ? `\nAction recommandée : ${input.suggestedAction}` : '',
      `\nVoir l'alerte : ${link}`,
      `Cet e-mail a été envoyé à votre adresse uniquement. VeilleAI ne confirme pas la lecture de cet e-mail.`,
    ].filter(Boolean);
    return { subject, html, text: textLines.join('\n') };
  }

  async dispatchStrategicAlert(input: StrategicAlertEmailInput): Promise<{
    status: 'SENT_TO_PROVIDER' | 'SKIPPED_PREFERENCE' | 'DUPLICATE_SKIPPED' | 'FAILED';
    deliveryId?: string;
    error?: string;
  }> {
    const dedupKey = input.dedupKey ?? `email:${input.alertId}:${input.recipientId ?? input.to}`;

    // 1) Préférences destinataire (si identifié).
    if (input.recipientId) {
      const pref = await this.notifications.getPreferences(input.recipientId);
      const allowed = this.notifications.shouldNotify(pref, {
        severity: input.severity,
        projectId: input.projectId,
        type: input.alertType,
        channel: 'email',
      });
      if (!allowed) return { status: 'SKIPPED_PREFERENCE' };
    }

    // 2) Anti-doublon : déjà envoyé avec cette clé → refus explicite.
    const existing: any = await (this.prisma as any).deliveryHistory.findFirst({
      where: { dedup_key: dedupKey, status: 'SENT_TO_PROVIDER' },
      select: { id: true },
    });
    if (existing) return { status: 'DUPLICATE_SKIPPED', deliveryId: existing.id };

    const { subject, html, text } = this.buildStrategicAlertEmail(input);

    // 3) Envoi avec retry borné côté transport (MailService), trace systématique.
    try {
      const res = await this.sendRaw({ to: input.to, subject, html, text });
      const row: any = await (this.prisma as any).deliveryHistory.create({
        data: {
          alertId: input.alertId,
          projectId: input.projectId,
          channel: 'EMAIL',
          recipient: input.to,
          recipient_id: input.recipientId ?? null,
          status: 'SENT_TO_PROVIDER',
          attempts: 1,
          provider_ref: res.providerRef ?? null,
          dedup_key: dedupKey,
          sent_at: new Date(),
        },
      });
      return { status: 'SENT_TO_PROVIDER', deliveryId: row.id };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Échec diffusion e-mail alerte ${input.alertId} → ${input.to} : ${message}`);
      const row: any = await (this.prisma as any).deliveryHistory.create({
        data: {
          alertId: input.alertId,
          projectId: input.projectId,
          channel: 'EMAIL',
          recipient: input.to,
          recipient_id: input.recipientId ?? null,
          status: 'FAILED',
          attempts: 3,
          error_message: message.slice(0, 2000),
          dedup_key: dedupKey,
        },
      }).catch(() => null);
      return { status: 'FAILED', deliveryId: row?.id, error: message };
    }
  }

  async listDeliveries(projectId: string, page = 1, limit = 20) {
    const safePage = Math.max(1, page);
    const safeLimit = Math.min(100, Math.max(1, limit));
    const [data, total] = await Promise.all([
      (this.prisma as any).deliveryHistory.findMany({
        where: { projectId },
        orderBy: { createdAt: 'desc' },
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
      }),
      (this.prisma as any).deliveryHistory.count({ where: { projectId } }),
    ]);
    return { data, total, page: safePage, limit: safeLimit, totalPages: Math.ceil(total / safeLimit) };
  }
}
