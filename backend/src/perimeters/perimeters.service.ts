import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class PerimetersService {
  constructor(private prisma: PrismaService) {}

  private async checkProjectAccess(
    projectId: string,
    userId: string,
    write = false,
  ) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: { organisation: { include: { members: true } } },
    });
    if (!project) throw new NotFoundException('Projet introuvable');
    if (project.owner_user_id === userId) return project;
    const member = project.organisation?.members.find(
      (m) => m.user_id === userId && m.statut === 'ACTIF',
    );
    if (member) {
      if (write && member.role === 'LECTEUR') {
        throw new ForbiddenException(
          'Accès en lecture seule — modification non autorisée pour votre rôle',
        );
      }
      return project;
    }
    throw new ForbiddenException('Accès refusé');
  }

  /** Résout le projet d'une hypothèse (axe → objectif) et vérifie l'accès. */
  private async checkHypothesisAccess(
    hypothesisId: string,
    userId: string,
    write = false,
  ): Promise<string> {
    const hypothesis = await this.prisma.projectHypothesis.findUnique({
      where: { id: hypothesisId },
      include: {
        axis: { include: { objective: { include: { project: true } } } },
      },
    });
    if (!hypothesis) throw new NotFoundException('Hypothèse introuvable');
    const project = hypothesis.axis?.objective?.project;
    if (!project) throw new NotFoundException('Projet de l hypothèse introuvable');
    await this.checkProjectAccess(project.id, userId, write);
    return project.id;
  }

  async createPerimeter(projectId: string, userId: string, data: any) {
    await this.checkProjectAccess(projectId, userId, true);

    const type = data.type === 'SECTORAL' ? 'SECTORAL' : 'GEOGRAPHIC';
    const name = data.name || data.value || 'Périmètre';

    return this.prisma.projectPerimeter.create({
      data: {
        name,
        type,
        value: data.value || null,
        project_id: projectId,
        objective_id: data.objective_id || null,
        axis_id: data.axis_id || null,
      },
    });
  }

  async getPerimeters(projectId: string, userId: string) {
    await this.checkProjectAccess(projectId, userId);
    return this.prisma.projectPerimeter.findMany({
      where: { project_id: projectId },
      orderBy: { created_at: 'desc' },
    });
  }

  async assignToHypothesis(
    hypothesisId: string,
    perimeterId: string,
    userId: string,
  ) {
    const projectId = await this.checkHypothesisAccess(hypothesisId, userId, true);
    const perimeter = await this.prisma.projectPerimeter.findUnique({
      where: { id: perimeterId },
    });
    if (!perimeter) throw new NotFoundException('Périmètre introuvable');
    if (perimeter.project_id !== projectId) {
      throw new BadRequestException(
        "Ce périmètre n'appartient pas au projet de l'hypothèse",
      );
    }
    const existing = await this.prisma.hypothesisPerimeter.findFirst({
      where: { hypothesis_id: hypothesisId, perimeter_id: perimeterId },
    });
    if (existing) throw new BadRequestException('Périmètre déjà assigné');
    return this.prisma.hypothesisPerimeter.create({
      data: { hypothesis_id: hypothesisId, perimeter_id: perimeterId },
    });
  }

  async removeFromHypothesis(
    hypothesisId: string,
    perimeterId: string,
    userId: string,
  ) {
    await this.checkHypothesisAccess(hypothesisId, userId, true);
    await this.prisma.hypothesisPerimeter.deleteMany({
      where: { hypothesis_id: hypothesisId, perimeter_id: perimeterId },
    });
    return { message: 'Périmètre retiré de l hypothèse' };
  }

  async deletePerimeter(perimeterId: string, userId: string) {
    const perimeter = await this.prisma.projectPerimeter.findUnique({
      where: { id: perimeterId },
    });
    if (!perimeter) throw new NotFoundException('Périmètre introuvable');
    await this.checkProjectAccess(perimeter.project_id, userId, true);
    await this.prisma.projectPerimeter.delete({ where: { id: perimeterId } });
    return { message: 'Périmètre supprimé' };
  }
}
