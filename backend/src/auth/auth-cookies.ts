import type { Request, Response } from 'express';
import * as crypto from 'crypto';

/**
 * Gestion centralisée des cookies de session.
 *
 * Les jetons ne sont plus exposés au JavaScript : ils voyagent dans des
 * cookies `HttpOnly`. Un cookie CSRF lisible (double soumission) protège les
 * méthodes qui modifient l'état.
 *
 * Aucune valeur de secret n'est définie ici : les jetons sont fournis par
 * `AuthService`. Ce module ne fait que les transporter.
 */

export const ACCESS_COOKIE = 'va_at';
export const REFRESH_COOKIE = 'va_rt';
export const ADMIN_COOKIE = 'va_admin';
export const CSRF_COOKIE = 'va_csrf';
export const CSRF_HEADER = 'x-csrf-token';

/** Durées alignées sur les jetons eux-mêmes. */
const ACCESS_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 1 jour (JWT `expiresIn: '1d'`)
const ADMIN_MAX_AGE_MS = 8 * 60 * 60 * 1000; // 8 heures
const REFRESH_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 jours
const CSRF_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * `Secure` est activé uniquement sur demande explicite (`COOKIE_SECURE=true`).
 *
 * Le déploiement actuellement accessible est en **HTTP** (port 8080, aucune
 * terminaison TLS vérifiée). Un cookie `Secure` y serait ignoré par le
 * navigateur et casserait la connexion. Quand un certificat valide sera en
 * place devant le backend, passer `COOKIE_SECURE=true`.
 */
export function useSecureCookies(): boolean {
  return process.env.COOKIE_SECURE === 'true';
}

const baseOptions = () => ({
  sameSite: 'lax' as const,
  secure: useSecureCookies(),
  httpOnly: true,
});

export function setSessionCookies(
  res: Response,
  accessToken: string,
  refreshToken: string,
): string {
  res.cookie(ACCESS_COOKIE, accessToken, {
    ...baseOptions(),
    path: '/',
    maxAge: ACCESS_MAX_AGE_MS,
  });
  // Le refresh ne part que vers les routes d'authentification.
  res.cookie(REFRESH_COOKIE, refreshToken, {
    ...baseOptions(),
    path: '/api/auth',
    maxAge: REFRESH_MAX_AGE_MS,
  });
  return setCsrfCookie(res);
}

export function setAdminCookie(res: Response, token: string): string {
  res.cookie(ADMIN_COOKIE, token, {
    ...baseOptions(),
    path: '/',
    maxAge: ADMIN_MAX_AGE_MS,
  });
  return setCsrfCookie(res);
}

export function clearSessionCookies(res: Response): void {
  res.clearCookie(ACCESS_COOKIE, { path: '/', ...baseOptions() });
  res.clearCookie(REFRESH_COOKIE, { path: '/api/auth', ...baseOptions() });
  res.clearCookie(CSRF_COOKIE, { path: '/', ...baseOptions(), httpOnly: false });
}

export function clearAdminCookie(res: Response): void {
  res.clearCookie(ADMIN_COOKIE, { path: '/', ...baseOptions() });
}

/** Le cookie CSRF est lisible par le frontend : seul transport, aucune valeur secrète. */
export function setCsrfCookie(res: Response): string {
  const token = crypto.randomBytes(32).toString('hex');
  res.cookie(CSRF_COOKIE, token, {
    ...baseOptions(),
    httpOnly: false,
    path: '/',
    maxAge: CSRF_MAX_AGE_MS,
  });
  return token;
}

/** Lecture d'un cookie sans dépendance externe (`cookie-parser` non installé). */
export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers?.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== name) continue;
    const raw = part.slice(index + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return undefined;
}

/** Comparaison en temps constant, tolérante aux longueurs différentes. */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}
