import { UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AuthService } from '../auth.service';

/**
 * Tests du durcissement de `AuthService`, sans base de données.
 *
 * Les doublures vérifient deux choses distinctes :
 *  - la requête réellement demandée à Prisma (le `select` d'organisation) ;
 *  - la décision prise sur les données renvoyées.
 */
function buildService(overrides: Record<string, any> = {}) {
  const prisma = {
    user: { findUnique: jest.fn(), findFirst: jest.fn(), create: jest.fn() },
    refreshToken: {
      findUnique: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
      create: jest.fn(),
    },
    userActivityLog: { create: jest.fn() },
    passwordResetToken: { create: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
    membreOrganisation: { create: jest.fn(), findFirst: jest.fn() },
    organisation: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    ...overrides,
  };
  const jwt = { sign: jest.fn(() => 'signed-jwt') };
  const mail = { sendWelcomeEmail: jest.fn(), sendPasswordResetEmail: jest.fn() };
  const service = new AuthService(prisma as any, jwt as any, mail as any);
  return { service, prisma, jwt, mail };
}

describe('AuthService — durcissement', () => {
  it("ne demande jamais les codes d'invitation dans le login", async () => {
    const { service, prisma } = buildService();
    const hash = await bcrypt.hash('motdepasse-long-123', 4);
    prisma.user.findUnique.mockResolvedValue({
      id: 'u1',
      email: 'a@example.test',
      mot_de_passe: hash,
      statut: 'ACTIF',
      type_utilisateur: 'ORGANISATION',
      memberships: [],
    });

    const result = await service.login({
      email: 'a@example.test',
      mot_de_passe: 'motdepasse-long-123',
    });

    const query = prisma.user.findUnique.mock.calls[0][0];
    const orgSelect = query.include.memberships.include.organisation.select;
    expect(orgSelect.join_code_equipe).toBeUndefined();
    expect(orgSelect.join_code_lecteur).toBeUndefined();
    expect(orgSelect.id).toBe(true);
    expect(result.access_token).toBe('signed-jwt');
    expect((result.user as any).mot_de_passe).toBeUndefined();
  });

  it("ne demande pas les codes d'invitation dans /auth/me", async () => {
    const { service, prisma } = buildService();
    prisma.user.findUnique.mockResolvedValue({
      id: 'u1',
      email: 'a@example.test',
      mot_de_passe: 'hash',
      memberships: [],
      individual_projects: [],
    });

    await service.getMe('u1');

    const query = prisma.user.findUnique.mock.calls[0][0];
    const orgSelect = query.include.memberships.include.organisation.select;
    expect(orgSelect.join_code_equipe).toBeUndefined();
    expect(orgSelect.join_code_lecteur).toBeUndefined();
  });

  it('refuse le renouvellement quand le compte est suspendu et révoque ses jetons', async () => {
    const { service, prisma } = buildService();
    prisma.refreshToken.findUnique.mockResolvedValue({
      token: 'r1',
      expires_at: new Date(Date.now() + 60_000),
      user: { id: 'u1', email: 'a@example.test', statut: 'SUSPENDU' },
    });

    await expect(service.refreshToken('r1')).rejects.toThrow(
      UnauthorizedException,
    );
    expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({
      where: { user_id: 'u1' },
    });
  });

  it('refuse un refresh expiré et supprime le jeton', async () => {
    const { service, prisma } = buildService();
    prisma.refreshToken.findUnique.mockResolvedValue({
      token: 'r1',
      expires_at: new Date(Date.now() - 1000),
      user: { id: 'u1', email: 'a@example.test', statut: 'ACTIF' },
    });

    await expect(service.refreshToken('r1')).rejects.toThrow(
      UnauthorizedException,
    );
    expect(prisma.refreshToken.delete).toHaveBeenCalledWith({
      where: { token: 'r1' },
    });
  });

  describe('loginSuperAdmin', () => {
    const original = {
      email: process.env.SUPER_ADMIN_EMAIL,
      password: process.env.SUPER_ADMIN_PASSWORD,
      hash: process.env.SUPER_ADMIN_PASSWORD_HASH,
      nodeEnv: process.env.NODE_ENV,
    };

    afterEach(() => {
      const restore = (key: string, value: string | undefined) => {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      };
      restore('SUPER_ADMIN_EMAIL', original.email);
      restore('SUPER_ADMIN_PASSWORD', original.password);
      restore('SUPER_ADMIN_PASSWORD_HASH', original.hash);
      restore('NODE_ENV', original.nodeEnv);
    });

    it('refuse toute connexion en production sans configuration', async () => {
      delete process.env.SUPER_ADMIN_EMAIL;
      delete process.env.SUPER_ADMIN_PASSWORD;
      delete process.env.SUPER_ADMIN_PASSWORD_HASH;
      process.env.NODE_ENV = 'production';

      const { service } = buildService();
      await expect(
        service.loginSuperAdmin({
          email: 'admin@veille.com',
          password: 'SuperAdmin2024!',
        }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('accepte le hash bcrypt configuré et refuse le mauvais mot de passe', async () => {
      process.env.NODE_ENV = 'test';
      process.env.SUPER_ADMIN_EMAIL = 'admin@example.test';
      process.env.SUPER_ADMIN_PASSWORD_HASH = await bcrypt.hash(
        'phrase-de-passe-longue',
        4,
      );
      delete process.env.SUPER_ADMIN_PASSWORD;

      const { service } = buildService();
      await expect(
        service.loginSuperAdmin({
          email: 'admin@example.test',
          password: 'mauvais',
        }),
      ).rejects.toThrow(UnauthorizedException);

      const ok = await service.loginSuperAdmin({
        email: 'ADMIN@example.test',
        password: 'phrase-de-passe-longue',
      });
      expect(ok.role).toBe('SUPER_ADMIN');
    });

    it('conserve le fonctionnement du développement sans configuration', async () => {
      delete process.env.SUPER_ADMIN_EMAIL;
      delete process.env.SUPER_ADMIN_PASSWORD;
      delete process.env.SUPER_ADMIN_PASSWORD_HASH;
      process.env.NODE_ENV = 'development';

      const { service } = buildService();
      const ok = await service.loginSuperAdmin({
        email: 'admin@veille.com',
        password: 'SuperAdmin2024!',
      });
      expect(ok.role).toBe('SUPER_ADMIN');
    });
  });
});
