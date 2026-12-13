import type { NextFunction, Request, Response } from 'express';
import {
  ACCESS_COOKIE,
  ADMIN_COOKIE,
  CSRF_COOKIE,
  CSRF_HEADER,
  readCookie,
  safeEqual,
} from '../auth/auth-cookies';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Routes qui établissent une session et ne consomment pas le cookie existant.
 *
 * Sans cette exemption, un cookie `va_admin` résiduel (session super-admin non
 * fermée) faisait échouer `POST /auth/login` en 403 : le middleware exigeait un
 * jeton CSRF que le frontend ne pouvait plus lire après l'effacement de
 * `va_csrf`. Ces routes ne modifient aucun état au nom de l'utilisateur
 * courant ; le risque de « login CSRF » reste couvert par le JSON obligatoire
 * (le DTO rejette un corps de formulaire) et par CORS.
 */
const CSRF_EXEMPT_PATHS = new Set([
  '/auth/login',
  '/auth/admin/login',
  '/auth/register',
  '/auth/register/organisation',
  '/auth/register/invitation',
  '/auth/forgot-password',
  '/auth/reset-password',
]);

function isCsrfExempt(path: string): boolean {
  if (CSRF_EXEMPT_PATHS.has(path)) return true;
  // Acceptation d'invitation : jeton porté par l'URL, pas par un cookie.
  return path.startsWith('/auth/invitation/');
}

/**
 * Protection CSRF par double soumission.
 *
 * Principe : l'authentification par cookie impose une vérification CSRF.
 * Le frontend lit le cookie `va_csrf` (volontairement lisible) et le renvoie
 * dans l'en-tête `X-CSRF-Token`. Un site tiers ne peut ni lire le cookie ni
 * poser cet en-tête sur une requête inter-origine.
 *
 * Portée : uniquement les requêtes authentifiées par cookie. Les clients qui
 * utilisent `Authorization: Bearer` (outils, tests) ne sont pas concernés.
 */
export function csrfProtection(req: Request, res: Response, next: NextFunction) {
  if (SAFE_METHODS.has(req.method)) return next();
  if (isCsrfExempt(req.path)) return next();

  const usesCookieAuth =
    readCookie(req, ACCESS_COOKIE) || readCookie(req, ADMIN_COOKIE);
  if (!usesCookieAuth) return next();

  const cookieToken = readCookie(req, CSRF_COOKIE);
  const headerToken = req.headers[CSRF_HEADER];
  const provided = Array.isArray(headerToken) ? headerToken[0] : headerToken;

  if (!cookieToken || !provided || !safeEqual(cookieToken, provided)) {
    return res.status(403).json({
      statusCode: 403,
      message: 'Jeton CSRF absent ou invalide',
    });
  }
  return next();
}

/**
 * En-têtes de sécurité HTTP, sans dépendance externe (`helmet` non installé).
 *
 * La CSP n'est volontairement pas posée ici : le frontend est servi par Vite
 * en développement et par un hébergeur statique en production. Poser une CSP
 * côté API n'aurait aucun effet sur les pages. Voir le rapport de sécurité.
 */
export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  // Expose l'en-tête CSRF aux clients inter-origines autorisés.
  res.setHeader('Access-Control-Expose-Headers', 'X-CSRF-Token');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader(
      'Strict-Transport-Security',
      'max-age=31536000; includeSubDomains',
    );
  }
  next();
}

/**
 * Origines CORS par environnement.
 *
 * Aucune adresse IP publique n'est codée en dur : elle change selon le
 * serveur. Si l'accès par IP doit rester ouvert, l'ajouter via `CORS_ORIGINS`
 * dans l'environnement concerné.
 *
 * `CORS_ORIGINS` (séparée par des virgules) **remplace entièrement** la liste
 * par défaut de l'environnement. Absente ou vide : liste par défaut.
 */
const DEVELOPMENT_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:8080',
  'http://127.0.0.1:8080',
];

const PRODUCTION_ORIGINS = [
  'http://veille.falta.tn:8080',
  'https://veille.falta.tn',
  'https://veille.falta.tn:8080',
];

function normalizeOrigin(value: string): string {
  return value.trim().replace(/\/$/, '');
}

/** Liste par défaut de l'environnement (`NODE_ENV=production` ou non). */
export function defaultOriginsForEnvironment(
  env: string | undefined = process.env.NODE_ENV,
): string[] {
  return env === 'production' ? [...PRODUCTION_ORIGINS] : [...DEVELOPMENT_ORIGINS];
}

export function allowedOrigins(): string[] {
  const raw = (process.env.CORS_ORIGINS || '').trim();
  if (!raw) return defaultOriginsForEnvironment();

  const configured = raw
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);
  return configured.length > 0 ? configured : defaultOriginsForEnvironment();
}

/**
 * Callback d'origine pour `enableCors`.
 * - requête sans `Origin` (curl, serveur à serveur) : autorisée ;
 * - origine listée : autorisée ;
 * - toute autre : refusée (aucun en-tête `Access-Control-Allow-Origin`).
 */
export function corsOriginCallback(
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean) => void,
) {
  if (!origin) return callback(null, true);
  const normalized = origin.replace(/\/$/, '');
  if (allowedOrigins().includes(normalized)) return callback(null, true);
  return callback(null, false);
}
