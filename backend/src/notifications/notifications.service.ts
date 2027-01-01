import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Phase 4 Lot 3 : notifications internes + préférences de diffusion.
 * Une notification n'est créée que si les préférences de l'utilisateur
 * l'autorisent (canal, sévérité minimale, projets suivis, plages silencieuses).
 * Les préférences absentes = valeurs par défaut explicites ci-dessous.
 */
export const SEVERITY_ORDER: Record<string, number> = {
  INFO: 0,
  LOW: 1,
  WARNING: 2,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
};

export const DEFAULT_PREFERENCES = {
  inAppEnabled: true,
  emailEnabled: true,
  emailTypes: null as string[] | null,
  minSeverity: 'INFO',
  frequency: 'IMMEDIATE',
  projectIds: null as string[] | null,
  quietStart: null as string | null,
  quietEnd: null as string | null,
  digestEnabled: false,
};

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async getPreferences(userId: string) {
    const pref: any = await (this.prisma as any).userNotificationPreference.findUnique({
      where: { userId },
    });
    return pref ?? { userId, ...DEFAULT_PREFERENCES, isDefault: true };
  }

  async updatePreferences(userId: string, patch: Record<string, unknown>) {
    const allowed = [
      'inAppEnabled',
      'emailEnabled',
      'emailTypes',
      'minSeverity',
      'frequency',
      'projectIds',
      'quietStart',
      'quietEnd',
      'digestEnabled',
    ];
    const data: any = {};
    for (const k of allowed) if (k in patch) data[k] = patch[k];
    if (data.minSeverity && !(data.minSeverity in SEVERITY_ORDER)) {
      throw new Error(`minSeverity invalide : ${data.minSeverity}`);
    }
    if (data.frequency && !['IMMEDIATE', 'DAILY', 'WEEKLY'].includes(data.frequency)) {
      throw new Error(`frequency invalide : ${data.frequency}`);
    }
    return (this.prisma as any).userNotificationPreference.upsert({
      where: { userId },
      create: { userId, ...DEFAULT_PREFERENCES, ...data },
      update: data,
    });
  }

  /** Évalue si une notification/e-mail est autorisé par les préférences. */
  shouldNotify(pref: any, opts: { severity?: string | null; projectId?: string | null; type?: string | null; channel: 'inApp' | 'email' }): boolean {
    if (!pref) return true;
    if (opts.channel === 'inApp' && pref.inAppEnabled === false) return false;
    if (opts.channel === 'email' && pref.emailEnabled === false) return false;
    if (opts.channel === 'email') {
      // La synthèse a été demandée explicitement : seuls le canal et digestEnabled comptent.
      if (opts.type === 'DIGEST') return true;
      // Avec une synthèse active, l'e-mail immédiat est réservé au critique.
      if (pref.digestEnabled && pref.frequency && pref.frequency !== 'IMMEDIATE' && opts.severity !== 'CRITICAL') {
        return false;
      }
    }
    const min = SEVERITY_ORDER[pref.minSeverity ?? 'INFO'] ?? 0;
    const sev = SEVERITY_ORDER[opts.severity ?? 'INFO'] ?? 0;
    if (sev < min) return false;
    if (Array.isArray(pref.projectIds) && pref.projectIds.length > 0 && opts.projectId) {
      if (!pref.projectIds.includes(opts.projectId)) return false;
    }
    if (opts.channel === 'email' && Array.isArray(pref.emailTypes) && pref.emailTypes.length > 0 && opts.type) {
      if (!pref.emailTypes.includes(opts.type)) return false;
    }
    // Plages silencieuses : e-mail immédiat différé (le digest Lot 5 prendra le relais).
    if (opts.channel === 'email' && pref.quietStart && pref.quietEnd) {
      const now = new Date();
      const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const inQuiet = pref.quietStart <= pref.quietEnd
        ? hhmm >= pref.quietStart && hhmm < pref.quietEnd
        : hhmm >= pref.quietStart || hhmm < pref.quietEnd;
      if (inQuiet && pref.frequency === 'IMMEDIATE') return false;
    }
    return true;
  }

  async notifyUser(opts: {
    userId: string;
    alertId?: string | null;
    projectId?: string | null;
    title: string;
    body?: string | null;
    type?: string;
    severity?: string | null;
  }) {
    const pref = await this.getPreferences(opts.userId);
    if (!this.shouldNotify(pref, { severity: opts.severity, projectId: opts.projectId, type: opts.type, channel: 'inApp' })) {
      return null;
    }
    return (this.prisma as any).notification.create({
      data: {
        userId: opts.userId,
        alertId: opts.alertId ?? null,
        projectId: opts.projectId ?? null,
        title: opts.title,
        body: opts.body ?? null,
        type: opts.type ?? 'INFO',
        severity: opts.severity ?? null,
      },
    });
  }

  async listForUser(userId: string, filters: { type?: string; severity?: string; projectId?: string; unreadOnly?: boolean; page?: number; limit?: number } = {}) {
    const page = Math.max(1, filters.page ?? 1);
    const limit = Math.min(100, Math.max(1, filters.limit ?? 20));
    const where: any = { userId };
    if (filters.type) where.type = filters.type;
    if (filters.severity) where.severity = filters.severity;
    if (filters.projectId) where.projectId = filters.projectId;
    if (filters.unreadOnly) where.isRead = false;
    const [data, total] = await Promise.all([
      (this.prisma as any).notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: { alert: { select: { id: true, status: true, severity: true, alert_type: true } } },
      }),
      (this.prisma as any).notification.count({ where }),
    ]);
    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async markRead(notificationId: string, userId: string) {
    const res = await (this.prisma as any).notification.updateMany({
      where: { id: notificationId, userId },
      data: { isRead: true, readAt: new Date() },
    });
    return { updated: res.count };
  }

  async markAllRead(userId: string) {
    const res = await (this.prisma as any).notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
    return { updated: res.count };
  }

  async countUnread(userId: string) {
    const unread = await (this.prisma as any).notification.count({ where: { userId, isRead: false } });
    return { unread };
  }
}
