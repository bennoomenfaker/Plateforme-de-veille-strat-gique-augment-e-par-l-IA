import {
  Injectable,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OrgAccessService } from '../common/org-access.service';

@Injectable()
export class FoldersService {
  constructor(
    private prisma: PrismaService,
    private orgAccess: OrgAccessService,
  ) {}

  async createFolder(userId: string, data: any) {
    // Un dossier rattaché à une organisation exige un rôle d'écriture ACTIF.
    if (data.organisation_id) {
      const role = await this.orgAccess.getOrgMemberRole(
        data.organisation_id,
        userId,
      );
      if (!role || !this.orgAccess.canWrite(role)) {
        throw new ForbiddenException(
          "Accès refusé : vous n'avez pas le droit de créer un dossier dans cette organisation",
        );
      }
    }

    return this.prisma.folder.create({
      data: {
        nom: data.nom,
        description: data.description,
        owner_user_id: data.organisation_id ? null : userId,
        organisation_id: data.organisation_id || null,
      },
    });
  }

  /** Le dossier est modifiable par son propriétaire ou un rôle d'écriture de l'org. */
  private async canManageFolder(folder: any, userId: string): Promise<boolean> {
    if (folder.owner_user_id === userId) return true;
    if (!folder.organisation_id) return false;
    const role = await this.orgAccess.getOrgMemberRole(
      folder.organisation_id,
      userId,
    );
    return this.orgAccess.canWrite(role);
  }

  async getMyFolders(userId: string) {
    const memberships = await this.prisma.membreOrganisation.findMany({
      where: { user_id: userId, statut: 'ACTIF' },
      select: { organisation_id: true },
    });
    const orgIds = memberships.map((m) => m.organisation_id);

    return this.prisma.folder.findMany({
      where: {
        OR: [{ owner_user_id: userId }, { organisation_id: { in: orgIds } }],
      },
      include: { projects: { where: { is_deleted: false } } },
      orderBy: { created_at: 'desc' },
    });
  }

  async getFolder(folderId: string, userId: string) {
    const folder = await this.prisma.folder.findUnique({
      where: { id: folderId },
      include: { projects: { where: { is_deleted: false } } },
    });
    if (!folder) throw new NotFoundException('Dossier introuvable');

    if (folder.owner_user_id === userId) return folder;
    if (folder.organisation_id) {
      const role = await this.orgAccess.getOrgMemberRole(
        folder.organisation_id,
        userId,
      );
      if (role) return folder;
    }
    throw new ForbiddenException('Accès refusé à ce dossier');
  }

  async updateFolder(folderId: string, userId: string, data: any) {
    const folder = await this.prisma.folder.findUnique({
      where: { id: folderId },
    });
    if (!folder) throw new NotFoundException('Dossier introuvable');
    if (!(await this.canManageFolder(folder, userId)))
      throw new ForbiddenException('Accès refusé');

    return this.prisma.folder.update({
      where: { id: folderId },
      data: { nom: data.nom, description: data.description },
    });
  }

  async deleteFolder(folderId: string, userId: string) {
    const folder = await this.prisma.folder.findUnique({
      where: { id: folderId },
    });
    if (!folder) throw new NotFoundException('Dossier introuvable');
    if (!(await this.canManageFolder(folder, userId)))
      throw new ForbiddenException('Accès refusé');

    await this.prisma.folder.delete({ where: { id: folderId } });
    return { message: 'Dossier supprimé' };
  }
}
