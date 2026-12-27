import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Phase 4 Lot 6 : agrégations dashboards par projet et par rôle.
 * - Données 100% réelles (groupBy/count Prisma = requêtes SQL agrégées,
 *   jamais de chargement massif de documents pour des compteurs).
 * - Rôle dérivé des permissions existantes : propriétaire du projet ou
 *   OrgRole (PROPRIETAIRE/MANAGER = direction/responsable, EQUIPE_VEILLE =
 *   analyste, LECTEUR = lecteur). Le rôle affiché ne crée aucun droit :
 *   les gardes OrgAccess restent appliquées côté contrôleur.
 * - Aucune statistique fictive : un indicateur sans données vaut 0 explicite.
 */
@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  deriveRole(access: { orgRole: string | null; projectOwnerId?: string | null; userId: string }): string {
    if (access.projectOwnerId && access.projectOwnerId === access.userId) return 'RESPONSABLE_VEILLE';
    switch (access.orgRole) {
      case 'PROPRIETAIRE':
        return 'DIRECTION';
      case 'MANAGER':
        return 'RESPONSABLE_VEILLE';
      case 'EQUIPE_VEILLE':
        return 'ANALYSTE';
      case 'LECTEUR':
        return 'LECTEUR';
      default:
        return 'LECTEUR';
    }
  }

  async getProjectDashboard(projectId: string, role: string, since?: Date) {
    const createdAt = since ? { gte: since } : undefined;
    const [
      alertsBySeverity,
      alertsByStatus,
      alertsByType,
      unreadAlerts,
      risksByValidation,
      criticalRisks,
      insightsByStatus,
      notificationsCount,
      failedDeliveries,
      pendingValidation,
      weakSignalsByReview,
      activeTrendPoints,
      pendingDocumentReviews,
    ] = await Promise.all([
      (this.prisma as any).alert.groupBy({
        by: ['severity'],
        where: { projectId, ...(createdAt ? { createdAt } : {}) },
        _count: { _all: true },
      }),
      (this.prisma as any).alert.groupBy({
        by: ['status'],
        where: { projectId },
        _count: { _all: true },
      }),
      (this.prisma as any).alert.groupBy({
        by: ['alert_type'],
        where: { projectId, ...(createdAt ? { createdAt } : {}) },
        _count: { _all: true },
      }),
      (this.prisma as any).alert.count({ where: { projectId, isRead: false } }),
      (this.prisma as any).risk.groupBy({
        by: ['validation_status'],
        where: { project_id: projectId },
        _count: { _all: true },
      }),
      (this.prisma as any).risk.count({
        where: { project_id: projectId, criticality: { gte: 15 }, validation_status: { not: 'REJECTED' } },
      }),
      (this.prisma as any).insight.groupBy({
        by: ['status'],
        where: { project_id: projectId },
        _count: { _all: true },
      }),
      (this.prisma as any).notification.count({ where: { projectId } }),
      (this.prisma as any).deliveryHistory.count({
        where: { projectId, status: 'FAILED' },
      }),
      (this.prisma as any).alert.count({ where: { projectId, status: 'PENDING_REVIEW' } }),
      (this.prisma as any).weakSignal?.groupBy
        ? (this.prisma as any).weakSignal.groupBy({
            by: ['review_status'],
            where: { project_id: projectId, stale_since: null },
            _count: { _all: true },
          })
        : Promise.resolve([]),
      (this.prisma as any).trendPoint?.count
        ? (this.prisma as any).trendPoint.count({ where: { project_id: projectId } })
        : Promise.resolve(0),
      (this.prisma as any).documentQualificationReview?.count
        ? (this.prisma as any).documentQualificationReview.count({ where: { project_id: projectId } })
        : Promise.resolve(0),
    ]);

    const toMap = (rows: any[], key: string) =>
      Object.fromEntries(rows.map((r: any) => [r[key] ?? 'UNKNOWN', r._count?._all ?? 0]));

    const base: any = {
      projectId,
      role,
      since: since?.toISOString() ?? null,
      alerts: {
        bySeverity: toMap(alertsBySeverity, 'severity'),
        byStatus: toMap(alertsByStatus, 'status'),
        byType: toMap(alertsByType, 'alert_type'),
        unread: unreadAlerts,
        pendingValidation,
      },
      risks: {
        byValidation: toMap(risksByValidation, 'validation_status'),
        critical: criticalRisks,
      },
      insights: { byStatus: toMap(insightsByStatus, 'status') },
      notifications: { total: notificationsCount },
      deliveries: { failed: failedDeliveries },
      analytical: {
        weakSignalsByReview: toMap(weakSignalsByReview, 'review_status'),
        activeTrendPoints,
        documentReviewDecisions: pendingDocumentReviews,
      },
    };

    // Sections par rôle : seules les sections pertinentes sont exposées.
    if (role === 'DIRECTION' || role === 'RESPONSABLE_VEILLE') {
      base.priority = {
        criticalRisks,
        highAlerts: base.alerts.bySeverity['HIGH'] ?? 0,
        pendingValidation,
        failedDeliveries,
      };
    }
    if (role === 'ANALYSTE' || role === 'RESPONSABLE_VEILLE') {
      base.workload = {
        detected: base.alerts.byStatus['DETECTED'] ?? 0,
        inProgress: base.alerts.byStatus['IN_PROGRESS'] ?? 0,
        acknowledged: base.alerts.byStatus['ACKNOWLEDGED'] ?? 0,
      };
    }
    return base;
  }

  async getUserOverview(userId: string) {
    const [myAlerts, unreadAlerts, myNotifications, unreadNotifications, preferences] = await Promise.all([
      (this.prisma as any).alert.count({ where: { userId } }),
      (this.prisma as any).alert.count({ where: { userId, isRead: false } }),
      (this.prisma as any).notification.count({ where: { userId } }),
      (this.prisma as any).notification.count({ where: { userId, isRead: false } }),
      (this.prisma as any).userNotificationPreference.findUnique({ where: { userId } }),
    ]);
    return {
      userId,
      alerts: { mine: myAlerts, unread: unreadAlerts },
      notifications: { mine: myNotifications, unread: unreadNotifications },
      preferencesConfigured: !!preferences,
    };
  }
}
