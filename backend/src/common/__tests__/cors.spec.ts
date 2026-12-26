import { INestApplication } from '@nestjs/common';
import request = require('supertest');
import {
  allowedOrigins,
  corsOriginCallback,
  defaultOriginsForEnvironment,
} from '../security.middleware';

/**
 * Vérifie la configuration CORS par environnement et le préflight réel.
 *
 * Ce test prouve le comportement du serveur local. Il ne prouve pas que les
 * domaines sont joignables : DNS, TLS et reverse proxy sont hors de portée
 * (voir le rapport de sécurité, §7).
 */
const DEV_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:8080',
  'http://127.0.0.1:8080',
];

const PROD_ORIGINS = [
  'http://veille.falta.tn:8080',
  'https://veille.falta.tn',
  'https://veille.falta.tn:8080',
];

function buildApp(): Promise<INestApplication> {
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

  return Test.createTestingModule({ imports: [TestModule] })
    .compile()
    .then((moduleRef) => {
      const app = moduleRef.createNestApplication();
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
      return app.init().then(() => app);
    });
}

describe('CORS — listes par environnement', () => {
  const original = {
    nodeEnv: process.env.NODE_ENV,
    corsOrigins: process.env.CORS_ORIGINS,
  };

  afterEach(() => {
    if (original.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = original.nodeEnv;
    if (original.corsOrigins === undefined) delete process.env.CORS_ORIGINS;
    else process.env.CORS_ORIGINS = original.corsOrigins;
  });

  it('utilise les origines locales par défaut hors production', () => {
    delete process.env.NODE_ENV;
    delete process.env.CORS_ORIGINS;
    expect(defaultOriginsForEnvironment()).toEqual(DEV_ORIGINS);
    expect(allowedOrigins()).toEqual(DEV_ORIGINS);
  });

  it('utilise les domaines par défaut en production, sans adresse IP', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.CORS_ORIGINS;
    const origins = allowedOrigins();
    expect(origins).toEqual(PROD_ORIGINS);
    expect(origins.some((o) => /\/\/\d+\.\d+\.\d+\.\d+/.test(o))).toBe(false);
  });

  it('CORS_ORIGINS remplace entièrement la liste par défaut', () => {
    process.env.NODE_ENV = 'production';
    process.env.CORS_ORIGINS =
      'https://a.example, https://b.example/ ,http://10.0.0.5:8080';
    expect(allowedOrigins()).toEqual([
      'https://a.example',
      'https://b.example',
      'http://10.0.0.5:8080',
    ]);
  });

  it('une valeur vide retombe sur la liste de l’environnement', () => {
    process.env.NODE_ENV = 'production';
    process.env.CORS_ORIGINS = '   ';
    expect(allowedOrigins()).toEqual(PROD_ORIGINS);
  });
});

describe('CORS — préflight HTTP', () => {
  let app: INestApplication;
  let http: any;
  const original = {
    nodeEnv: process.env.NODE_ENV,
    corsOrigins: process.env.CORS_ORIGINS,
  };

  beforeEach(async () => {
    delete process.env.CORS_ORIGINS;
    app = await buildApp();
    http = request(app.getHttpServer());
  });

  afterEach(async () => {
    if (app) await app.close();
    if (original.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = original.nodeEnv;
    delete process.env.CORS_ORIGINS;
  });

  it.each(DEV_ORIGINS)(
    'en développement, autorise le preflight depuis %s',
    async (origin) => {
      process.env.NODE_ENV = 'development';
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
    },
  );

  it.each(PROD_ORIGINS)(
    'en production, autorise le preflight depuis %s',
    async (origin) => {
      process.env.NODE_ENV = 'production';
      const res = await http
        .options('/ping')
        .set('Origin', origin)
        .set('Access-Control-Request-Method', 'PATCH');

      expect(res.status).toBe(204);
      expect(res.headers['access-control-allow-origin']).toBe(origin);
      expect(res.headers['access-control-allow-credentials']).toBe('true');
    },
  );

  it('refuse un domaine de production en développement', async () => {
    process.env.NODE_ENV = 'development';
    const res = await http
      .options('/ping')
      .set('Origin', 'https://veille.falta.tn')
      .set('Access-Control-Request-Method', 'GET');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('refuse une IP publique absente de la liste', async () => {
    process.env.NODE_ENV = 'production';
    const res = await http
      .options('/ping')
      .set('Origin', 'http://91.134.139.163:8080')
      .set('Access-Control-Request-Method', 'GET');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it("n'envoie jamais le joker `*` et accepte l'IP si elle est configurée", async () => {
    process.env.NODE_ENV = 'production';
    process.env.CORS_ORIGINS =
      'http://91.134.139.163:8080,https://veille.falta.tn';
    const res = await http.get('/ping').set('Origin', 'http://91.134.139.163:8080');
    expect(res.headers['access-control-allow-origin']).toBe(
      'http://91.134.139.163:8080',
    );
    expect(res.headers['access-control-allow-origin']).not.toBe('*');
  });

  it('accepte une requête sans Origin (outil, serveur à serveur)', async () => {
    const res = await http.get('/ping');
    expect(res.status).toBe(200);
  });
});
