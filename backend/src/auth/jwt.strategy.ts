import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { getJwtSecret } from './jwt-secret';
import { PrismaService } from '../prisma/prisma.service';
import { ACCESS_COOKIE, ADMIN_COOKIE, readCookie } from './auth-cookies';

/**
 * Durée de validité du cache de statut compte.
 *
 * Un JWT est sans état : sans contrôle, un compte suspendu ou supprimé garde
 * l'accès jusqu'à l'expiration du jeton (24 h). Ce cache borne la fenêtre à
 * 30 secondes tout en évitant une requête base par appel API.
 */
const STATUS_CACHE_TTL_MS = 30_000;

interface CachedStatus {
  active: boolean;
  expiresAt: number;
}

/**
 * Choisit le cookie de session pertinent pour la route appelée.
 *
 * Deux sessions distinctes coexistent : `va_at` (utilisateur) et `va_admin`
 * (super-admin). Un navigateur peut porter les deux — par exemple un
 * administrateur déjà connecté à son espace utilisateur. Les routes `/admin`
 * doivent donc lire `va_admin` en priorité, les autres `va_at`, avec repli sur
 * l'autre cookie pour rester tolérant aux sessions partielles.
 */
export const extractSessionToken = (req: any): string | null => {
  if (!req) return null;
  const access = readCookie(req, ACCESS_COOKIE) ?? null;
  const admin = readCookie(req, ADMIN_COOKIE) ?? null;
  const path = typeof req.path === 'string' ? req.path : '';
  if (path.startsWith('/admin')) return admin ?? access;
  return access ?? admin;
};

/** Extrait le JWT du cookie `HttpOnly` (par défaut) ou de l'en-tête Bearer. */
const cookieExtractor = (req: any): string | null => extractSessionToken(req);

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  private readonly statusCache = new Map<string, CachedStatus>();

  constructor(private prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        cookieExtractor,
        ExtractJwt.fromAuthHeaderAsBearerToken(),
      ]),
      ignoreExpiration: false,
      secretOrKey: getJwtSecret(),
      // Aucun autre algorithme n'est accepté (pas de `alg` négociable).
      algorithms: ['HS256'],
    });
  }

  async validate(payload: any) {
    // Le super-admin n'a pas de ligne `User` : jeton dédié, rôle explicite.
    if (payload?.role === 'SUPER_ADMIN') {
      return {
        userId: 'super-admin',
        email: payload.email,
        role: 'SUPER_ADMIN',
      };
    }

    if (!payload?.sub) throw new UnauthorizedException('Jeton invalide');

    const active = await this.isAccountActive(payload.sub);
    if (!active) {
      throw new UnauthorizedException('Compte inactif ou introuvable');
    }

    return {
      userId: payload.sub,
      email: payload.email,
      role: payload.role || null,
    };
  }

  private async isAccountActive(userId: string): Promise<boolean> {
    const now = Date.now();
    const cached = this.statusCache.get(userId);
    if (cached && cached.expiresAt > now) return cached.active;

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { statut: true },
    });
    const active = user?.statut === 'ACTIF';

    // Purge opportuniste pour éviter une croissance illimitée du cache.
    if (this.statusCache.size > 5000) this.statusCache.clear();
    this.statusCache.set(userId, {
      active,
      expiresAt: now + STATUS_CACHE_TTL_MS,
    });
    return active;
  }
}
