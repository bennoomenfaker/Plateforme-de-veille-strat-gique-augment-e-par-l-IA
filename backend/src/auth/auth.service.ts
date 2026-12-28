import {
  Injectable,
  Logger,
  UnauthorizedException,
  ConflictException,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../auth-mail/mail.service';
import {
  normalizeEmail,
  assertValidPassword,
  BCRYPT_ROUNDS,
} from './auth.utils';
import { safeEqual } from './auth-cookies';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';

function generateJoinCode(): string {
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

/**
 * Champs d'organisation exposés au client authentifié.
 *
 * `join_code_equipe` et `join_code_lecteur` sont volontairement exclus :
 * un simple membre (y compris LECTEUR) ne doit pas pouvoir lire un code
 * d'invitation et s'octroyer des droits d'écriture avec un second compte.
 * Les codes restent disponibles au propriétaire via `/organisations/me`.
 */
const PUBLIC_ORGANISATION_SELECT = {
  id: true,
  nom: true,
  owner_id: true,
  created_at: true,
} as const;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
    private mailService: MailService,
  ) {}

  // ─── REGISTER INDIVIDUEL ─────────────────────────────────────────────────────
  async register(data: any) {
    const email = normalizeEmail(data.email);
    const existing = await this.prisma.user.findUnique({
      where: { email },
    });
    if (existing) throw new ConflictException('Email déjà utilisé');

    const hasPassword = typeof data.mot_de_passe === 'string' && data.mot_de_passe.length > 0;
    const password = hasPassword
      ? assertValidPassword(data.mot_de_passe, { email, nom: data.nom })
      : crypto.randomBytes(32).toString('hex');
    const hashedPassword = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const user = await this.prisma.user.create({
      data: {
        nom: data.nom,
        email,
        mot_de_passe: hashedPassword,
        type_utilisateur: 'INDIVIDUEL',
        // Une inscription sans mot de passe attend la définition via le lien email.
        statut: hasPassword ? 'ACTIF' : 'INACTIF',
      },
    });

    await this.logActivity(user.id, 'REGISTER', 'user', user.id);
    const resetToken = await this.generatePasswordResetToken(user.id);
    this.mailService
      .sendWelcomeEmail(user.email, user.nom, resetToken)
      .catch(() => {});
    const { mot_de_passe: _mot_de_passe, ...result } = user;
    return result;
  }

  // ─── REGISTER ORGANISATION (création ou adhésion) ───────────────────────────
  async registerOrganisation(data: any) {
    const email = normalizeEmail(data.email);
    const existing = await this.prisma.user.findUnique({
      where: { email },
    });
    if (existing) throw new ConflictException('Email déjà utilisé');

    const mode = data.mode === 'JOIN' ? 'JOIN' : 'CREATE';
    const hasPassword = typeof data.mot_de_passe === 'string' && data.mot_de_passe.length > 0;
    const password = hasPassword
      ? assertValidPassword(data.mot_de_passe, { email, nom: data.nom })
      : crypto.randomBytes(32).toString('hex');
    const hashedPassword = await bcrypt.hash(password, BCRYPT_ROUNDS);

    if (mode === 'CREATE') {
      const orgExists = await this.prisma.organisation.findUnique({
        where: { nom: data.nom_organisation.trim() },
      });
      if (orgExists) {
        throw new ConflictException(
          'Cette organisation existe déjà. Rejoignez-la avec le code fourni par le propriétaire.',
        );
      }

      const user = await this.prisma.user.create({
        data: {
          nom: data.nom,
          email,
          mot_de_passe: hashedPassword,
          type_utilisateur: 'ORGANISATION',
          statut: hasPassword ? 'ACTIF' : 'INACTIF',
        },
      });

      const organisation = await this.prisma.organisation.create({
        data: {
          nom: data.nom_organisation.trim(),
          owner_id: user.id,
          join_code_equipe: generateJoinCode(),
          join_code_lecteur: generateJoinCode(),
        },
      });

      await this.prisma.membreOrganisation.create({
        data: {
          organisation_id: organisation.id,
          user_id: user.id,
          role: 'PROPRIETAIRE',
          statut: 'ACTIF',
        },
      });

      await this.logActivity(
        user.id,
        'REGISTER_ORGANISATION',
        'organisation',
        organisation.id,
      );
      const resetToken = await this.generatePasswordResetToken(user.id);
      this.mailService
        .sendWelcomeEmail(user.email, user.nom, resetToken)
        .catch(() => {});
      const { mot_de_passe: _mot_de_passe, ...userResult } = user;
      return {
        user: userResult,
        organisation,
        join_codes: {
          equipe_veille: organisation.join_code_equipe,
          lecteur: organisation.join_code_lecteur,
        },
      };
    }

    // ─── JOIN : rejoindre une organisation existante ─────────────────────────
    const role = data.role;
    if (!role || !['EQUIPE_VEILLE', 'LECTEUR'].includes(role)) {
      throw new BadRequestException(
        'Rôle invalide. Choisissez Équipe de veille ou Lecteur.',
      );
    }
    if (!data.join_code?.trim()) {
      throw new BadRequestException(
        "Code confidentiel requis pour rejoindre l'organisation",
      );
    }

    const organisation = await this.prisma.organisation.findUnique({
      where: { nom: data.nom_organisation.trim() },
    });
    if (!organisation) {
      throw new NotFoundException(
        'Organisation introuvable. Vérifiez le nom exact.',
      );
    }

    const expectedCode =
      role === 'EQUIPE_VEILLE'
        ? organisation.join_code_equipe
        : organisation.join_code_lecteur;

    if (!expectedCode || data.join_code.trim().toUpperCase() !== expectedCode) {
      throw new BadRequestException('Code confidentiel incorrect pour ce rôle');
    }

    const user = await this.prisma.user.create({
      data: {
        nom: data.nom,
        email,
        mot_de_passe: hashedPassword,
        type_utilisateur: 'ORGANISATION',
        statut: hasPassword ? 'ACTIF' : 'INACTIF',
      },
    });

    await this.prisma.membreOrganisation.create({
      data: {
        organisation_id: organisation.id,
        user_id: user.id,
        role,
        statut: 'ACTIF',
      },
    });

    await this.logActivity(
      user.id,
      'JOIN_ORGANISATION',
      'organisation',
      organisation.id,
    );
    const resetToken = await this.generatePasswordResetToken(user.id);
    this.mailService
      .sendWelcomeEmail(user.email, user.nom, resetToken)
      .catch(() => {});
    const { mot_de_passe: _mot_de_passe, ...userResult } = user;
    return { user: userResult, organisation, role };
  }

  // ─── VALIDER TOKEN INVITATION ────────────────────────────────────────────────
  async verifyInvitation(token: string) {
    const invitation = await this.prisma.invitationOrganisation.findUnique({
      where: { token },
      include: { organisation: true },
    });

    if (!invitation) throw new BadRequestException('Token invalide');
    if (invitation.status !== 'PENDING') {
      throw new BadRequestException('Invitation déjà utilisée ou expirée');
    }
    if (invitation.expires_at < new Date()) {
      await this.prisma.invitationOrganisation.update({
        where: { token },
        data: { status: 'EXPIRED' },
      });
      throw new BadRequestException('Token expiré');
    }

    if (invitation.role === 'PROPRIETAIRE') {
      throw new BadRequestException('Invitation propriétaire non autorisée');
    }

    const user = await this.prisma.user.findUnique({
      where: { email: normalizeEmail(invitation.email) },
    });

    return {
      valid: true,
      email: normalizeEmail(invitation.email),
      nom_organisation: invitation.organisation.nom,
      role: invitation.role,
      userExists: !!user,
    };
  }

  async acceptInvitation(token: string) {
    const invitation = await this.prisma.invitationOrganisation.findUnique({
      where: { token },
      include: { organisation: true },
    });

    if (!invitation) throw new BadRequestException('Token invalide');
    if (invitation.status !== 'PENDING') {
      throw new BadRequestException('Invitation déjà utilisée ou expirée');
    }
    if (invitation.expires_at < new Date()) {
      await this.prisma.invitationOrganisation.update({
        where: { token },
        data: { status: 'EXPIRED' },
      });
      throw new BadRequestException('Token expiré');
    }

    if (invitation.role === 'PROPRIETAIRE') {
      throw new BadRequestException('Invitation propriétaire non autorisée');
    }

    const user = await this.prisma.user.findUnique({
      where: { email: normalizeEmail(invitation.email) },
    });
    if (!user) {
      throw new BadRequestException(
        "Vous devez d'abord créer un compte pour accepter cette invitation",
      );
    }

    const alreadyMember = await this.prisma.membreOrganisation.findFirst({
      where: { organisation_id: invitation.organisation_id, user_id: user.id },
    });
    if (alreadyMember) {
      throw new BadRequestException(
        'Vous êtes déjà membre de cette organisation',
      );
    }

    await this.prisma.membreOrganisation.create({
      data: {
        organisation_id: invitation.organisation_id,
        user_id: user.id,
        role: invitation.role,
        statut: 'ACTIF',
      },
    });

    await this.prisma.invitationOrganisation.update({
      where: { token },
      data: { status: 'ACCEPTED' },
    });

    await this.logActivity(
      user.id,
      'ACCEPT_INVITATION',
      'organisation',
      invitation.organisation_id,
    );

    return {
      message: 'Invitation acceptée avec succès',
      organisation: invitation.organisation.nom,
    };
  }

  async validateInvitation(token: string, data: any) {
    const invitation = await this.prisma.invitationOrganisation.findUnique({
      where: { token },
      include: { organisation: true },
    });

    if (!invitation) throw new BadRequestException('Token invalide');
    if (invitation.status !== 'PENDING') {
      throw new BadRequestException('Invitation déjà utilisée ou expirée');
    }
    if (invitation.expires_at < new Date()) {
      await this.prisma.invitationOrganisation.update({
        where: { token },
        data: { status: 'EXPIRED' },
      });
      throw new BadRequestException('Token expiré');
    }

    if (invitation.role === 'PROPRIETAIRE') {
      throw new BadRequestException('Invitation propriétaire non autorisée');
    }

    let user = await this.prisma.user.findUnique({
      where: { email: normalizeEmail(invitation.email) },
    });

    if (!user) {
      if (!data.mot_de_passe)
        throw new BadRequestException('Mot de passe requis');
      const hashedPassword = await bcrypt.hash(
        assertValidPassword(data.mot_de_passe, {
          email: normalizeEmail(invitation.email),
          nom: data.nom,
        }),
        BCRYPT_ROUNDS,
      );
      user = await this.prisma.user.create({
        data: {
          nom: data.nom,
          email: normalizeEmail(invitation.email),
          mot_de_passe: hashedPassword,
          type_utilisateur: 'ORGANISATION',
          statut: 'ACTIF',
        },
      });
    }

    const alreadyMember = await this.prisma.membreOrganisation.findFirst({
      where: { organisation_id: invitation.organisation_id, user_id: user.id },
    });
    if (alreadyMember)
      throw new BadRequestException(
        'Vous êtes déjà membre de cette organisation',
      );

    await this.prisma.membreOrganisation.create({
      data: {
        organisation_id: invitation.organisation_id,
        user_id: user.id,
        role: invitation.role,
        statut: 'ACTIF',
      },
    });

    await this.prisma.invitationOrganisation.update({
      where: { token },
      data: { status: 'ACCEPTED' },
    });

    await this.logActivity(
      user.id,
      'ACCEPT_INVITATION',
      'organisation',
      invitation.organisation_id,
    );
    const { mot_de_passe: _mot_de_passe, ...userResult } = user;
    return {
      message: 'Invitation acceptée',
      user: userResult,
      organisation: invitation.organisation,
      role: invitation.role,
    };
  }

  // ─── LOGIN ───────────────────────────────────────────────────────────────────
  async login(data: any) {
    const user = await this.prisma.user.findUnique({
      where: { email: normalizeEmail(data.email) },
      include: {
        memberships: {
          include: {
            organisation: { select: PUBLIC_ORGANISATION_SELECT },
          },
        },
      },
    });

    // Message volontairement générique pour ne pas révéler si l'email existe
    // (protection contre l'énumération de comptes / user enumeration).
    const invalidCredentials = () =>
      new UnauthorizedException('Email ou mot de passe incorrect');

    if (!user) throw invalidCredentials();

    const isValid = await bcrypt.compare(data.mot_de_passe, user.mot_de_passe);
    if (!isValid) throw invalidCredentials();

    // Le statut du compte n'est révélé qu'une fois l'identité prouvée.
    if (user.statut === 'SUSPENDU')
      throw new UnauthorizedException('Compte suspendu');
    if (user.statut === 'INACTIF')
      throw new UnauthorizedException('Compte inactif');

    const payload = {
      sub: user.id,
      email: user.email,
      type: user.type_utilisateur,
    };
    const accessToken = this.jwtService.sign(payload);
    const refreshToken = await this.generateRefreshToken(user.id);

    await this.logActivity(user.id, 'LOGIN', 'user', user.id);

    const { mot_de_passe: _mot_de_passe, ...userResult } = user;
    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      user: userResult,
    };
  }

  // ─── GET ME ──────────────────────────────────────────────────────────────────
  async getMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        memberships: {
          include: {
            organisation: { select: PUBLIC_ORGANISATION_SELECT },
          },
        },
        individual_projects: {
          where: { isActive: true },
          select: { id: true, nom: true, frequency: true },
        },
      },
    });

    if (!user) throw new UnauthorizedException('Utilisateur introuvable');
    const { mot_de_passe: _mot_de_passe, ...result } = user;
    return result;
  }

  // ─── PROFIL ──────────────────────────────────────────────────────────────────
  async updateProfile(
    userId: string,
    data: { nom?: string; photo_url?: string },
  ) {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(data.nom !== undefined ? { nom: data.nom } : {}),
        ...(data.photo_url !== undefined ? { photo_url: data.photo_url } : {}),
      },
    });
    await this.logActivity(userId, 'UPDATE_PROFILE', 'user', userId);
    const { mot_de_passe: _mot_de_passe, ...result } = user;
    return result;
  }

  async changePassword(
    userId: string,
    data: { currentPassword: string; newPassword: string },
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('Utilisateur introuvable');

    const valid = await bcrypt.compare(data.currentPassword, user.mot_de_passe);
    if (!valid) {
      throw new BadRequestException('Mot de passe actuel incorrect');
    }
    const newPassword = assertValidPassword(data.newPassword, {
      email: user.email,
      nom: user.nom,
    });

    const hashedPassword = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    await this.prisma.user.update({
      where: { id: userId },
      data: { mot_de_passe: hashedPassword },
    });
    await this.logActivity(userId, 'CHANGE_PASSWORD', 'user', userId);
    return { message: 'Mot de passe modifié avec succès' };
  }

  // ─── LOGIN SUPER ADMIN ───────────────────────────────────────────────────────
  /**
   * Connexion super-admin.
   *
   * Les identifiants doivent venir de l'environnement :
   *  - `SUPER_ADMIN_EMAIL` (obligatoire)
   *  - `SUPER_ADMIN_PASSWORD_HASH` (bcrypt, recommandé)
   *    ou `SUPER_ADMIN_PASSWORD` (clair, toléré pour compatibilité)
   *
   * En production, aucune valeur de repli n'est acceptée : sans configuration,
   * la connexion est refusée. En développement, l'ancien identifiant par défaut
   * reste accepté mais un avertissement explicite est journalisé à chaque essai.
   *
   * La comparaison est en temps constant pour ne pas fuiter d'information.
   */
  async loginSuperAdmin(data: any) {
    const email = normalizeEmail(data?.email);
    const password = typeof data?.password === 'string' ? data.password : '';

    const configuredEmail = normalizeEmail(process.env.SUPER_ADMIN_EMAIL || '');
    const configuredHash = (process.env.SUPER_ADMIN_PASSWORD_HASH || '').trim();
    const configuredPassword = process.env.SUPER_ADMIN_PASSWORD || '';
    const isProduction = process.env.NODE_ENV === 'production';

    const legacyEmail = 'admin@veille.com';
    const legacyPassword = 'SuperAdmin2024!';

    const isConfigured =
      configuredEmail.length > 0 &&
      (configuredHash.length > 0 || configuredPassword.length > 0);

    if (!isConfigured) {
      if (isProduction) {
        this.logger.error(
          'Connexion super-admin refusée : SUPER_ADMIN_EMAIL et ' +
            'SUPER_ADMIN_PASSWORD(_HASH) ne sont pas configurés.',
        );
        throw new UnauthorizedException('Accès refusé');
      }
      this.logger.warn(
        'Identifiants super-admin par défaut utilisés (développement). ' +
          'Définissez SUPER_ADMIN_EMAIL et SUPER_ADMIN_PASSWORD_HASH.',
      );
      if (email !== legacyEmail || !safeEqual(password, legacyPassword)) {
        throw new UnauthorizedException('Accès refusé');
      }
    } else {
      if (!safeEqual(email, configuredEmail)) {
        throw new UnauthorizedException('Accès refusé');
      }
      const passwordOk = configuredHash
        ? await bcrypt.compare(password, configuredHash)
        : safeEqual(password, configuredPassword);
      if (!passwordOk) throw new UnauthorizedException('Accès refusé');
    }

    const payload = {
      sub: 'super-admin',
      email: isConfigured ? configuredEmail : legacyEmail,
      role: 'SUPER_ADMIN',
    };
    const accessToken = this.jwtService.sign(payload, { expiresIn: '8h' });
    this.logger.log('Connexion super-admin réussie');
    return { access_token: accessToken, role: 'SUPER_ADMIN' };
  }

  // ─── REFRESH TOKEN ───────────────────────────────────────────────────────────
  async refreshToken(token: string) {
    const stored = await this.prisma.refreshToken.findUnique({
      where: { token },
      include: { user: true },
    });

    if (!stored) throw new UnauthorizedException('Refresh token invalide');
    if (stored.expires_at < new Date()) {
      await this.prisma.refreshToken.delete({ where: { token } });
      throw new UnauthorizedException('Refresh token expiré');
    }

    // Un compte suspendu ou inactif ne peut plus renouveler sa session.
    // Révoquer immédiatement ses refresh tokens empêche toute reprise.
    if (stored.user.statut !== 'ACTIF') {
      await this.prisma.refreshToken.deleteMany({
        where: { user_id: stored.user.id },
      });
      throw new UnauthorizedException('Compte non actif');
    }

    const payload = {
      sub: stored.user.id,
      email: stored.user.email,
      type: stored.user.type_utilisateur,
    };
    const newAccessToken = this.jwtService.sign(payload);
    const newRefreshToken = await this.generateRefreshToken(stored.user.id);
    await this.prisma.refreshToken.delete({ where: { token } });
    return { access_token: newAccessToken, refresh_token: newRefreshToken };
  }

  // ─── LOGOUT ──────────────────────────────────────────────────────────────────
  async logout(token: string | undefined, userId: string) {
    if (token) {
      await this.prisma.refreshToken.deleteMany({ where: { token } });
    }
    await this.logActivity(userId, 'LOGOUT', 'user', userId);
    return { message: 'Déconnexion réussie' };
  }

  /** Révoque toutes les sessions d'un utilisateur (changement de mot de passe). */
  async revokeAllSessions(userId: string) {
    await this.prisma.refreshToken.deleteMany({ where: { user_id: userId } });
  }

  // ─── FORGOT PASSWORD ─────────────────────────────────────────────────────────
  async requestPasswordReset(email: string) {
    const user = await this.prisma.user.findUnique({
      where: { email: normalizeEmail(email) },
    });
    if (!user) return { message: 'Si cet email existe, un lien a été envoyé' };
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto
      .createHash('sha256')
      .update(rawToken)
      .digest('hex');
    const expiresAt = new Date(Date.now() + 3600000);
    await this.prisma.passwordResetToken.create({
      data: { user_id: user.id, token_hash: tokenHash, expires_at: expiresAt },
    });
    this.mailService
      .sendPasswordResetEmail(user.email, rawToken)
      .catch(() => {});
    return { message: 'Si cet email existe, un lien a été envoyé' };
  }

  // ─── RESET PASSWORD ──────────────────────────────────────────────────────────
  async resetPassword(token: string, newPassword: string) {
    if (typeof token !== 'string' || token.length === 0) {
      throw new BadRequestException('Token invalide ou expiré');
    }
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const stored = await this.prisma.passwordResetToken.findFirst({
      where: {
        token_hash: tokenHash,
        used_at: null,
        expires_at: { gte: new Date() },
      },
    });
    if (!stored) throw new BadRequestException('Token invalide ou expiré');
    const password = assertValidPassword(newPassword);
    const hashedPassword = await bcrypt.hash(password, BCRYPT_ROUNDS);
    await this.prisma.user.update({
      where: { id: stored.user_id },
      // Ce parcours sert à l’activation initiale et à la réinitialisation.
      // Dans les deux cas, le compte devient actif après validation du mot de passe.
      data: { mot_de_passe: hashedPassword, statut: 'ACTIF' },
    });
    await this.prisma.passwordResetToken.update({
      where: { id: stored.id },
      data: { used_at: new Date() },
    });
    return { message: 'Mot de passe réinitialisé avec succès' };
  }

  // ─── HELPERS ─────────────────────────────────────────────────────────────────
  private async generatePasswordResetToken(userId: string): Promise<string> {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto
      .createHash('sha256')
      .update(rawToken)
      .digest('hex');
    const expiresAt = new Date(Date.now() + 3600000);
    await this.prisma.passwordResetToken.create({
      data: { user_id: userId, token_hash: tokenHash, expires_at: expiresAt },
    });
    return rawToken;
  }

  private async generateRefreshToken(userId: string): Promise<string> {
    const token = crypto.randomBytes(64).toString('hex');
    const expires = new Date(Date.now() + 7 * 24 * 3600000);
    await this.prisma.refreshToken.create({
      data: { user_id: userId, token, expires_at: expires },
    });
    return token;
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
