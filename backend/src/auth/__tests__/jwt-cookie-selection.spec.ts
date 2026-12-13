import { extractSessionToken } from '../jwt.strategy';

/**
 * Sélection du cookie de session selon la route.
 *
 * Deux cookies `HttpOnly` coexistent : `va_at` (utilisateur) et `va_admin`
 * (super-admin). La régression corrigée le 2026-12-13 : `va_admin` était
 * déposé au login admin mais jamais lu, donc `/admin/*` répondait 403.
 */
describe('JwtStrategy — sélection du cookie de session', () => {
  const req = (cookies: Record<string, string>, path = '/projects') => ({
    path,
    headers: {
      cookie: Object.entries(cookies)
        .map(([k, v]) => `${k}=${v}`)
        .join('; '),
    },
  });

  it('lit le cookie utilisateur sur une route métier', () => {
    expect(extractSessionToken(req({ va_at: 'user-token' }))).toBe('user-token');
  });

  it('lit le cookie admin sur une route /admin', () => {
    expect(
      extractSessionToken(req({ va_admin: 'admin-token' }, '/admin/dashboard')),
    ).toBe('admin-token');
  });

  it("préfère le cookie admin sur /admin quand l'utilisateur est aussi connecté", () => {
    expect(
      extractSessionToken(
        req({ va_at: 'user-token', va_admin: 'admin-token' }, '/admin/users'),
      ),
    ).toBe('admin-token');
  });

  it("préfère le cookie utilisateur hors /admin quand les deux existent", () => {
    expect(
      extractSessionToken(req({ va_at: 'user-token', va_admin: 'admin-token' })),
    ).toBe('user-token');
  });

  it("se replie sur l'autre cookie si le cookie attendu est absent", () => {
    expect(extractSessionToken(req({ va_at: 'user-token' }, '/admin/dashboard'))).toBe(
      'user-token',
    );
    expect(extractSessionToken(req({ va_admin: 'admin-token' }))).toBe('admin-token');
  });

  it('renvoie null sans cookie ni requête', () => {
    expect(extractSessionToken(req({}))).toBeNull();
    expect(extractSessionToken(null)).toBeNull();
  });
});
