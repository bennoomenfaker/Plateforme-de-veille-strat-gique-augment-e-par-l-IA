import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { redactSecretsDeep } from '../common/redact';

@Injectable()
export class HypothesesService {
  constructor(private prisma: PrismaService) {}

  private async checkAxisAccess(
    axisId: string,
    userId: string,
    write = false,
  ) {
    const axis = await this.prisma.projectAxis.findUnique({
      where: { id: axisId },
      include: {
        objective: {
          include: {
            project: {
              include: { organisation: { include: { members: true } } },
            },
          },
        },
      },
    });
    if (!axis) throw new NotFoundException('Axe introuvable');
    const project = axis.objective.project;
    if (project.owner_user_id === userId) return axis;
    const member = project.organisation?.members.find(
      (m) => m.user_id === userId && m.statut === 'ACTIF',
    );
    if (member) {
      if (write && member.role === 'LECTEUR') {
        throw new ForbiddenException(
          'Accès en lecture seule — modification non autorisée pour votre rôle',
        );
      }
      return axis;
    }
    throw new ForbiddenException('Accès refusé');
  }

  async createHypothesis(axisId: string, userId: string, data: any) {
    await this.checkAxisAccess(axisId, userId, true);
    const count = await this.prisma.projectHypothesis.count({
      where: { axis_id: axisId },
    });

    const hypothesis = await this.prisma.projectHypothesis.create({
      data: {
        content: data.content,
        priority: data.priority || count + 1,
        statut: data.statut || 'OPEN',
        axis_id: axisId,
      },
    });

    await this.logActivity(
      userId,
      'CREATE_HYPOTHESIS',
      'hypothesis',
      hypothesis.id,
    );
    return hypothesis;
  }

  async getHypotheses(axisId: string, userId: string) {
    await this.checkAxisAccess(axisId, userId);
    const hypotheses = await this.prisma.projectHypothesis.findMany({
      where: { axis_id: axisId },
      include: {
        collection_plans: { include: { sources: true, keywords: true } },
        hypothesis_perimeters: { include: { perimeter: true } },
      },
      orderBy: { priority: 'asc' },
    });
    // Ne jamais exposer `metadata.api_key` / `api_headers` au client.
    return redactSecretsDeep(hypotheses);
  }

  /**
   * Point 5 : CRUD Complet (Update & Réaffectation)
   */
  async updateHypothesis(hypothesisId: string, userId: string, data: any) {
    const hypothesis = await this.prisma.projectHypothesis.findUnique({
      where: { id: hypothesisId },
    });
    if (!hypothesis) throw new NotFoundException('Hypothèse introuvable');

    // Vérifier l'accès à l'axe actuel
    await this.checkAxisAccess(hypothesis.axis_id, userId, true);

    // Point 4.1 : Si on change d'axe (réaffectation), vérifier l'accès au nouvel axe
    if (data.axis_id && data.axis_id !== hypothesis.axis_id) {
      await this.checkAxisAccess(data.axis_id, userId, true);
    }

    const updated = await this.prisma.projectHypothesis.update({
      where: { id: hypothesisId },
      data: {
        content: data.content,
        priority: data.priority,
        statut: data.statut,
        axis_id: data.axis_id, // Support de la réaffectation
      },
    });

    await this.logActivity(
      userId,
      'UPDATE_HYPOTHESIS',
      'hypothesis',
      hypothesisId,
    );
    return updated;
  }

  /**
   * Point 5 : CRUD Complet (Delete)
   */
  async reorderHypotheses(axisId: string, userId: string, orderedIds: string[]) {
    await this.checkAxisAccess(axisId, userId, true);
    // Ne réordonner que les hypothèses appartenant réellement à cet axe.
    const owned = await this.prisma.projectHypothesis.findMany({
      where: { id: { in: orderedIds }, axis_id: axisId },
      select: { id: true },
    });
    const allowed = new Set(owned.map((h) => h.id));
    await this.prisma.$transaction(async (tx) => {
      for (let i = 0; i < orderedIds.length; i++) {
        if (!allowed.has(orderedIds[i])) continue;
        await tx.projectHypothesis.update({
          where: { id: orderedIds[i] },
          data: { priority: i + 1 },
        });
      }
    });
    return { message: 'Ordre des hypothèses mis à jour' };
  }

  async deleteHypothesis(hypothesisId: string, userId: string) {
    const hypothesis = await this.prisma.projectHypothesis.findUnique({
      where: { id: hypothesisId },
    });
    if (!hypothesis) throw new NotFoundException('Hypothèse introuvable');

    await this.checkAxisAccess(hypothesis.axis_id, userId, true);

    // La suppression supprimera automatiquement les plans de collecte liés (Cascade)
    await this.prisma.projectHypothesis.delete({ where: { id: hypothesisId } });

    await this.logActivity(
      userId,
      'DELETE_HYPOTHESIS',
      'hypothesis',
      hypothesisId,
    );
    return { message: 'Hypothèse supprimée avec succès' };
  }

  private async logActivity(
    userId: string,
    action: string,
    entityType: string,
    entityId: string,
  ) {
    try {
      await this.prisma.userActivityLog.create({
        data: { user_id: userId, action, entityType, entityId },
      });
    } catch {}
  }
}
