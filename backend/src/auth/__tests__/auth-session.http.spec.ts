import { INestApplication, ValidationPipe } from '@nestjs/common';
import request = require('supertest');

/**
 * Tests HTTP du nouveau modèle de session.
 *
 * Aucune base de données : `AuthService` est remplacé par un double et
 * `JwtAuthGuard` par un guard minimal. Le test porte uniquement sur le
 * transport (cookies, CSRF, absence de jeton dans le corps) et sur le câblage
 * des routes.
 */
const TEST_SECRET = 'auth-session-test-secret-'.padEnd(48, 'q');

describe('Auth — session HTTP (cookies HttpOnly + CSRF)', () => {
  let app: INestApplication;
  let http: any;

  const user = { id: 'u1', nom: 'Test', email: 'test@example.test' };

  const fakeAuthService = {
    login: jest.fn(async () => ({
      access_token: 'access-token-value',
      refresh_token: 'refresh-token-value',
      user,
    })),
    refreshToken: jest.fn(async () => ({
      access_token: 'access-token-2',
      refresh_token: 'refresh-token-2',
    })),
    logout: jest.fn(async () => ({ message: 'Déconnexion réussie' })),
    loginSuperAdmin: jest.fn(async () => ({
      access_token: 'admin-token',
      role: 'SUPER_ADMIN',
    })),
    getMe: jest.fn(async () => user),
  };

  beforeAll(async () => {
    process.env.JWT_SECRET = TEST_SECRET;
    process.env.COOKIE_SECURE = 'false';

    const { Test } = require('@nestjs/testing');
    const { ThrottlerModule } = require('@nestjs/throttler');
    const { AuthController } = require('../auth.controller');
    const { AuthService } = require('../auth.service');
    const { JwtAuthGuard } = require('../jwt.guard');
    const { csrfProtection, securityHeaders } = require('../../common/security.middleware');
    const express = require('express');

    class StubJwtGuard {
      canActivate(context: any) {
        const req = context.switchToHttp().getRequest();
        req.user = { userId: user.id, email: user.email };
        return true;
      }
    }

    const moduleRef = await Test.createTestingModule({
      imports: [
        ThrottlerModule.forRoot({
          throttlers: [{ name: 'auth', ttl: 60000, limit: 1000 }],
        }),
      ],
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: fakeAuthService }],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(StubJwtGuard)
      .compile();

    app = moduleRef.createNestApplication();
    app.use(express.json());
    app.use(securityHeaders);
    app.use(csrfProtection);
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    http = request(app.getHttpServer());
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  function cookiesFrom(response: any): string[] {
    const raw = response.headers['set-cookie'];
    if (!raw) return [];
    return Array.isArray(raw) ? raw : [raw];
  }

  function findCookie(cookies: string[], name: string): string | undefined {
    return cookies.find((c) => c.startsWith(`${name}=`));
  }

  it('dépose les jetons en cookies HttpOnly et ne les renvoie jamais dans le corps', async () => {
    const res = await http
      .post('/auth/login')
      .send({ email: 'test@example.test', mot_de_passe: 'motdepasse-long-123' })
      .expect(201);

    expect(res.body.access_token).toBeUndefined();
    expect(res.body.refresh_token).toBeUndefined();
    expect(res.body.user).toEqual(user);

    const cookies = cookiesFrom(res);
    const access = findCookie(cookies, 'va_at');
    const refresh = findCookie(cookies, 'va_rt');
    const csrf = findCookie(cookies, 'va_csrf');

    expect(access).toBeDefined();
    expect(access).toContain('HttpOnly');
    expect(access).toContain('Path=/');
    expect(refresh).toBeDefined();
    expect(refresh).toContain('HttpOnly');
    expect(refresh).toContain('Path=/api/auth');
    expect(csrf).toBeDefined();
    // Le cookie CSRF doit rester lisible par le frontend.
    expect(csrf).not.toContain('HttpOnly');
  });

  it('refuse une mutation avec cookie de session mais sans en-tête CSRF', async () => {
    await http
      .post('/auth/logout')
      .set('Cookie', 'va_at=abc; va_csrf=expected-token')
      .send({})
      .expect(403);

    expect(fakeAuthService.logout).not.toHaveBeenCalled();
  });

  it('accepte une mutation avec cookie de session et en-tête CSRF identique', async () => {
    await http
      .post('/auth/logout')
      .set('Cookie', 'va_at=abc; va_csrf=expected-token')
      .set('X-CSRF-Token', 'expected-token')
      .send({})
      .expect(201);

    expect(fakeAuthService.logout).toHaveBeenCalledWith(undefined, user.id);
  });

  it("n'exige pas de CSRF pour un client sans cookie (Bearer / outil)", async () => {
    await http.post('/auth/logout').send({}).expect(201);
    expect(fakeAuthService.logout).toHaveBeenCalled();
  });

  it("autorise le login malgré un cookie admin résiduel sans jeton CSRF", async () => {
    await http
      .post('/auth/login')
      .set('Cookie', 'va_admin=stale-admin-token')
      .send({ email: 'test@example.test', mot_de_passe: 'motdepasse-long-123' })
      .expect(201);

    expect(fakeAuthService.login).toHaveBeenCalled();
  });

  it("autorise le login admin malgré un cookie utilisateur résiduel", async () => {
    await http
      .post('/auth/admin/login')
      .set('Cookie', 'va_at=stale-user-token')
      .send({ email: 'admin@example.test', password: 'motdepasse-long-123' })
      .expect(201);
  });

  it("continue d'exiger le CSRF pour le logout même avec un cookie admin", async () => {
    await http
      .post('/auth/logout')
      .set('Cookie', 'va_admin=stale-admin-token')
      .send({})
      .expect(403);
  });

  it('renouvelle la session depuis le cookie de refresh et efface les cookies au logout', async () => {
    const refreshRes = await http
      .post('/auth/refresh')
      .set('Cookie', 'va_rt=refresh-token-value; va_csrf=tok')
      .set('X-CSRF-Token', 'tok')
      .send({})
      .expect(201);

    expect(refreshRes.body.access_token).toBeUndefined();
    expect(findCookie(cookiesFrom(refreshRes), 'va_at')).toBeDefined();
    expect(fakeAuthService.refreshToken).toHaveBeenCalledWith('refresh-token-value');

    const logoutRes = await http
      .post('/auth/logout')
      .set('Cookie', 'va_at=abc; va_rt=refresh-token-value; va_csrf=tok')
      .set('X-CSRF-Token', 'tok')
      .send({})
      .expect(201);

    const cleared = cookiesFrom(logoutRes);
    expect(cleared.some((c) => c.startsWith('va_at=;'))).toBe(true);
    expect(cleared.some((c) => c.startsWith('va_rt=;'))).toBe(true);
  });

  it('rejette un corps de login non conforme au DTO', async () => {
    await http
      .post('/auth/login')
      .send({ email: 'pas-un-email', mot_de_passe: '', role: 'ADMIN' })
      .expect(400);
  });

  it('pose le cookie admin et ne renvoie pas le jeton', async () => {
    const res = await http
      .post('/auth/admin/login')
      .send({ email: 'admin@example.test', password: 'motdepasse-long-123' })
      .expect(201);

    expect(res.body.access_token).toBeUndefined();
    expect(res.body.role).toBe('SUPER_ADMIN');
    const admin = findCookie(cookiesFrom(res), 'va_admin');
    expect(admin).toBeDefined();
    expect(admin).toContain('HttpOnly');
  });
});
