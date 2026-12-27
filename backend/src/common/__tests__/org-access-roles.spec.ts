import { ForbiddenException } from '@nestjs/common';
import { OrgAccessService } from '../org-access.service';
import { OrganisationsService } from '../../organisations/organisations.service';

function projectWithMember(role: string, statut = 'ACTIF') {
  return {
    id: 'p-1',
    owner_user_id: 'owner-individuel',
    organisation_id: 'org-1',
    organisation: {
      members: [
        { user_id: 'owner-individuel', role: 'PROPRIETAIRE', statut: 'ACTIF' },
        { user_id: 'manager-1', role: 'MANAGER', statut: 'ACTIF' },
        { user_id: 'equipe-1', role: 'EQUIPE_VEILLE', statut },
        { user_id: 'lecteur-1', role: 'LECTEUR', statut: 'ACTIF' },
      ],
    },
  };
}

describe('OrgAccessService — rôles projet et parité individuel/organisation', () => {
  it('autorise l’écriture au propriétaire individuel et aux rôles d’équipe, pas au Lecteur', async () => {
    const prisma: any = {
      project: { findUnique: jest.fn().mockResolvedValue(projectWithMember('MANAGER')) },
    };
    const service = new OrgAccessService(prisma);

    await expect(service.assertProjectWrite('p-1', 'owner-individuel')).resolves.toMatchObject({ canWrite: true });
    await expect(service.assertProjectWrite('p-1', 'manager-1')).resolves.toMatchObject({ canWrite: true, orgRole: 'MANAGER' });
    await expect(service.assertProjectWrite('p-1', 'equipe-1')).resolves.toMatchObject({ canWrite: true, orgRole: 'EQUIPE_VEILLE' });
    await expect(service.assertProjectRead('p-1', 'lecteur-1')).resolves.toMatchObject({ canWrite: false, orgRole: 'LECTEUR' });
    await expect(service.assertProjectWrite('p-1', 'lecteur-1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.assertProjectWrite('p-1', 'lecteur-1')).rejects.toThrow(/lecture seule/);
  });

  it('refuse un membre désactivé et un utilisateur sans accès', async () => {
    const prisma: any = {
      project: { findUnique: jest.fn().mockResolvedValue(projectWithMember('EQUIPE_VEILLE', 'DESACTIVE')) },
    };
    const service = new OrgAccessService(prisma);

    await expect(service.assertProjectRead('p-1', 'equipe-1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.assertProjectRead('p-1', 'inconnu')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('réserve la propriété de l’organisation au seul PROPRIETAIRE actif', async () => {
    const roles: Record<string, string | null> = {
      'owner-1': 'PROPRIETAIRE',
      'manager-1': 'MANAGER',
      'equipe-1': 'EQUIPE_VEILLE',
      'lecteur-1': 'LECTEUR',
    };
    const prisma: any = {
      membreOrganisation: {
        findFirst: jest.fn().mockImplementation(({ where }: any) => Promise.resolve(roles[where.user_id] ? { role: roles[where.user_id] } : null)),
      },
    };
    const service = new OrgAccessService(prisma);

    await expect(service.assertOrgOwner('org-1', 'owner-1')).resolves.toBeUndefined();
    for (const userId of ['manager-1', 'equipe-1', 'lecteur-1', 'inconnu']) {
      await expect(service.assertOrgOwner('org-1', userId)).rejects.toBeInstanceOf(ForbiddenException);
    }
  });
});

describe('OrganisationsService — seuls les Propriétaires modifient les membres', () => {
  function buildService(actorRole: string) {
    const prisma: any = {
      membreOrganisation: {
        findFirst: jest.fn().mockImplementation(({ where }: any) => {
          if (where.user_id) return Promise.resolve({ role: actorRole, statut: 'ACTIF' });
          return Promise.resolve({ id: 'member-row-1', user_id: 'membre-1', role: 'LECTEUR' });
        }),
        update: jest.fn().mockResolvedValue({ id: 'member-row-1', role: 'MANAGER' }),
        delete: jest.fn().mockResolvedValue({}),
      },
      organisation: { update: jest.fn().mockResolvedValue({ id: 'org-1' }) },
      userActivityLog: { create: jest.fn().mockResolvedValue({}) },
      invitationOrganisation: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const orgAccess: any = {
      assertOrgOwner: jest.fn().mockImplementation(async (_orgId: string, userId: string) => {
        if (userId !== 'owner-1') throw new ForbiddenException('Accès réservé au propriétaire');
      }),
    };
    const mailService: any = { sendInvitationEmail: jest.fn().mockResolvedValue({}) };
    const service = new OrganisationsService(prisma, orgAccess, mailService);
    return { service, prisma, orgAccess };
  }

  it('un Manager ne peut ni changer un rôle, ni révoquer, ni régénérer les codes', async () => {
    const { service, prisma } = buildService('MANAGER');

    await expect(service.changeMemberRole('org-1', 'manager-1', 'membre-1', 'MANAGER')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.revokeMember('org-1', 'manager-1', 'membre-1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.regenerateJoinCodes('org-1', 'manager-1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.membreOrganisation.update).not.toHaveBeenCalled();
    expect(prisma.membreOrganisation.delete).not.toHaveBeenCalled();
    expect(prisma.organisation.update).not.toHaveBeenCalled();
  });

  it('un Lecteur ne peut pas modifier les membres ni les permissions', async () => {
    const { service, prisma } = buildService('LECTEUR');

    await expect(service.changeMemberStatus('org-1', 'lecteur-1', 'membre-1', 'DESACTIVE')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.inviteMember('org-1', 'lecteur-1', { email: 'a@example.tn', role: 'MANAGER' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.membreOrganisation.update).not.toHaveBeenCalled();
  });

  it('le Propriétaire peut changer un rôle, mais pas créer un second Propriétaire', async () => {
    const { service, prisma } = buildService('PROPRIETAIRE');

    await expect(service.changeMemberRole('org-1', 'owner-1', 'membre-1', 'MANAGER')).resolves.toMatchObject({ message: 'Rôle modifié' });
    expect(prisma.membreOrganisation.update).toHaveBeenCalled();
    await expect(service.changeMemberRole('org-1', 'owner-1', 'membre-1', 'PROPRIETAIRE')).rejects.toBeInstanceOf(ForbiddenException);
  });
});
