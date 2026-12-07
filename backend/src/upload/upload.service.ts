import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '../../generated/prisma';
import * as crypto from 'crypto';
import * as fs from 'fs';

@Injectable()
export class UploadService {
  constructor(private prisma: PrismaService) {}

  async uploadPdf(file: any, planId: string, userId: string) {
    const plan = await this.prisma.collectionPlan.findUnique({
      where: { id: planId },
      include: {
        hypothesis: {
          include: {
            axis: {
              include: {
                objective: {
                  include: {
                    project: {
                      include: {
                        organisation: { include: { members: true } },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!plan) throw new NotFoundException('Plan de collecte introuvable');

    const project = plan.hypothesis.axis.objective.project;
    if (!this.hasProjectAccess(project, userId)) {
      throw new ForbiddenException('Accès refusé');
    }

    const fileBuffer = fs.readFileSync(file.path);
    const hash = crypto.createHash('sha256').update(fileBuffer).digest('hex');

    // Vérifier le doublon **dans le projet courant uniquement** : un fichier
    // identique déposé dans un autre projet ne doit jamais être renvoyé ici.
    const existing = await this.prisma.rawItem.findUnique({
      where: { project_id_hash: { project_id: project.id, hash } },
    });
    if (existing) {
      this.removeFileQuietly(file.path);
      return {
        message: 'Ce fichier existe déjà',
        raw_item_id: existing.id,
        duplicate: true,
      };
    }

    // Extraire le texte du PDF
    let contentRaw: string | null = null;
    try {
      const pdfParse = require('pdf-parse');
      const pdfData = await pdfParse(fileBuffer);
      contentRaw = pdfData.text?.trim() || null;
    } catch (err) {
      // Si extraction échoue, on continue sans texte
      contentRaw = null;
    }

    try {
      const rawItem = await this.prisma.rawItem.create({
        data: {
          project_id: project.id,
          collection_plan_id: planId,
          source_type: 'UPLOAD',
          source_name: 'Upload utilisateur',
          source_url: null,
          article_url: null,
          file_path: file.path,
          title: file.originalname.replace('.pdf', '').replace(/_/g, ' '),
          content_raw: contentRaw,
          published_at: new Date(),
          hash,
          metadata: {
            originalName: file.originalname,
            size: file.size,
            mimetype: file.mimetype,
            pages: null,
          },
        },
      });

      return {
        message: 'PDF uploadé avec succès',
        raw_item_id: rawItem.id,
        file_path: file.path,
        duplicate: false,
        has_text: !!contentRaw,
      };
    } catch (err) {
      // Course concurrente : un autre upload du même fichier dans ce projet a
      // gagné entre le `findUnique` et le `create`. Seul P2002 (unicité
      // project_id + hash) signifie « doublon » ; toute autre erreur est
      // remontée telle quelle (panne DB, FK, etc.).
      if (this.isProjectHashUniqueError(err)) {
        const winner = await this.prisma.rawItem.findUnique({
          where: { project_id_hash: { project_id: project.id, hash } },
        });
        this.removeFileQuietly(file.path);
        if (winner) {
          return {
            message: 'Ce fichier existe déjà',
            raw_item_id: winner.id,
            duplicate: true,
          };
        }
      }
      this.removeFileQuietly(file.path);
      throw err;
    }
  }

  /**
   * Vrai uniquement pour une violation de l'unicité `(project_id, hash)`.
   *
   * Ne jamais classer en « doublon documentaire » une violation d'une autre
   * contrainte unique. Si Prisma ne fournit pas la cible de la contrainte, on
   * refuse de deviner : l'erreur reste une panne visible (aucune perte
   * silencieuse).
   */
  private isProjectHashUniqueError(err: unknown): boolean {
    if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return false;
    if (err.code !== 'P2002') return false;
    const target = (err.meta as { target?: unknown } | undefined)?.target;
    return (
      this.targetIncludes(target, 'project_id') &&
      this.targetIncludes(target, 'hash')
    );
  }

  private targetIncludes(target: unknown, field: string): boolean {
    if (target == null) return false;
    if (Array.isArray(target)) return target.includes(field);
    return String(target).includes(field);
  }

  private removeFileQuietly(filePath: string) {
    try {
      if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      // Fichier déjà absent : rien à faire.
    }
  }

  async getUploadsByPlan(planId: string, userId: string) {
    await this.assertPlanAccess(planId, userId);
    return this.prisma.rawItem.findMany({
      where: { collection_plan_id: planId, source_type: 'UPLOAD' },
      orderBy: { fetched_at: 'desc' },
    });
  }

  async deleteUpload(rawItemId: string, userId: string) {
    const rawItem = await this.prisma.rawItem.findUnique({
      where: { id: rawItemId },
      include: {
        processed_item: true,
      },
    });

    if (!rawItem) throw new NotFoundException('Document introuvable');
    if (rawItem.source_type !== 'UPLOAD') {
      throw new BadRequestException(
        'Seuls les PDF uploadés peuvent être supprimés',
      );
    }

    // Les documents d'un autre tenant doivent être indiscernables d'un
    // identifiant inexistant : 404, jamais 403 (pas d'oracle d'existence).
    const planProject = await this.getPlanProject(rawItem.collection_plan_id);
    if (!this.hasProjectAccess(planProject, userId)) {
      throw new NotFoundException('Document introuvable');
    }

    // Cohérence projet / plan : un document ne doit être supprimé que dans le
    // projet auquel son plan appartient réellement.
    if (planProject.id !== rawItem.project_id) {
      throw new ForbiddenException(
        "Le document n'appartient pas au projet de son plan de collecte",
      );
    }
    const processedId = rawItem.processed_item?.id;

    if (processedId) {
      await this.prisma.enrichedItem.deleteMany({
        where: { processed_item_id: processedId },
      });
      await this.prisma.processedItem.delete({ where: { id: processedId } });
    }

    if (rawItem.file_path) {
      try {
        if (fs.existsSync(rawItem.file_path)) fs.unlinkSync(rawItem.file_path);
      } catch {
        // Fichier déjà absent sur disque
      }
    }

    await this.prisma.rawItem.delete({ where: { id: rawItemId } });

    return { message: 'PDF supprimé avec succès', id: rawItemId };
  }

  private async getPlanProject(planId: string) {
    const plan = await this.prisma.collectionPlan.findUnique({
      where: { id: planId },
      include: {
        hypothesis: {
          include: {
            axis: {
              include: {
                objective: {
                  include: {
                    project: {
                      include: { organisation: { include: { members: true } } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!plan) throw new NotFoundException('Plan de collecte introuvable');
    return plan.hypothesis.axis.objective.project;
  }

  private async assertPlanAccess(planId: string, userId: string) {
    const project = await this.getPlanProject(planId);
    if (!this.hasProjectAccess(project, userId)) {
      throw new ForbiddenException('Accès refusé');
    }
  }

  /**
   * Propriétaire du projet ou membre `ACTIF` de son organisation.
   * Même règle de lecture que `OrgAccessService` (Phase 0).
   */
  private hasProjectAccess(
    project: {
      owner_user_id: string | null;
      organisation?: {
        members: Array<{ user_id: string; statut: string }>;
      } | null;
    },
    userId: string,
  ): boolean {
    return (
      project.owner_user_id === userId ||
      !!project.organisation?.members.some(
        (m) => m.user_id === userId && m.statut === 'ACTIF',
      )
    );
  }
}
