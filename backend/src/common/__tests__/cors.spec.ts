import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { allowedOrigins, corsOriginCallback } from '../security.middleware';

/**
 * Vérifie la configuration CORS réellement appliquée par `enableCors`.
 *
 * Ce test prouve le comportement du serveur local, pas l'accessibilité réseau
 * des domaines : un domaine peut être autorisé ici et injoignable (DNS, TLS,
 * pare-feu). Les deux vérifications sont séparées dans le rapport.
 */
const REQUIRED_ORIGINS = [
  'http://91.134.139.163:8080',
  'http://veille.falta.tn:8080',
  'https://veille.falta.tn',
  'https://veille.falta.tn:8080',
];

describe('CORS — liste blanche', () => {
  let app: INestApplication;
  let http: any;

  beforeAll(async () => {
    // Aucune variable d'environnement : on teste la liste par défaut.
    delete process.env.CORS_ORIGINS;
    delete process.env.FRONTEND_URL;

    const { Test } = require('@nestjs/testing');
    const { Controller, Get, Module } = require('@nestjs/common');

    @Controller('ping')
    class PingController {
      @Get()
      ping() {
        return { ok: true };
      }
    }

    @Module({ controllers: [PingController] })
    class TestModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [TestModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.enableCors({
      origin: corsOriginCallback,
      credentials: true,
      methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'X-CSRF-Token',
        'X-Requested-With',
      ],
      maxAge: 600,
      optionsSuccessStatus: 204,
    });
    await app.init();
    http = request(app.getHttpServer());
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it.each(REQUIRED_ORIGINS)('autorise le preflight depuis %s', async (origin) => {
    const res = await http
      .options('/ping')
      .set('Origin', origin)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type,x-csrf-token');

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(origin);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    expect(res.headers['access-control-allow-methods']).toContain('PATCH');
    expect(
      res.headers['access-control-allow-headers'].toLowerCase(),
    ).toContain('x-csrf-token');
  });

  it('autorise localhost et 127.0.0.1 en développement', async () => {
    for (const origin of ['http://localhost:8080', 'http://127.0.0.1:8080']) {
      const res = await http
        .options('/ping')
        .set('Origin', origin)
        .set('Access-Control-Request-Method', 'GET');
      expect(res.status).toBe(204);
      expect(res.headers['access-control-allow-origin']).toBe(origin);
    }
  });

  it("n'envoie aucun en-tête CORS à une origine inconnue", async () => {
    const res = await http
      .options('/ping')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST');

    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it("n'utilise jamais le joker `*`", async () => {
    for (const origin of REQUIRED_ORIGINS) {
      const res = await http.get('/ping').set('Origin', origin);
      expect(res.headers['access-control-allow-origin']).not.toBe('*');
      expect(res.headers['access-control-allow-origin']).toBe(origin);
    }
  });

  it('accepte une requête sans Origin (outil, serveur à serveur)', async () => {
    const res = await http.get('/ping');
    expect(res.status).toBe(200);
  });

  it('accepte la variable CORS_ORIGINS comme remplacement complet', () => {
    process.env.CORS_ORIGINS = 'https://a.example, https://b.example/';
    expect(allowedOrigins()).toEqual(['https://a.example', 'https://b.example']);
    delete process.env.CORS_ORIGINS;
    expect(allowedOrigins()).toEqual(expect.arrayContaining(REQUIRED_ORIGINS));
  });
});
