import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import {
  allowedOrigins,
  corsOriginCallback,
  csrfProtection,
  securityHeaders,
} from './common/security.middleware';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Les fichiers de `uploads/` ne sont plus servis en statique public :
  // ils passent par `UploadController` (JWT + contrôle d'accès projet).
  // Voir `backend/src/upload/upload.service.ts#serveFile`.

  // Limite la taille des corps JSON pour éviter un déni de service simple.
  app.useBodyParser('json', { limit: '1mb' });
  app.useBodyParser('urlencoded', { limit: '1mb', extended: true });

  // Derrière un reverse proxy TLS, fait confiance au premier proxy pour
  // l'IP cliente. Activé uniquement sur demande explicite.
  if (process.env.TRUST_PROXY === 'true') {
    app.set('trust proxy', 1);
  }

  // CORS : liste blanche explicite, credentials requis par les cookies.
  // Une origine non listée ne reçoit aucun en-tête CORS (pas de `*`).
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
    // Preflight mis en cache 10 minutes par le navigateur.
    maxAge: 600,
    optionsSuccessStatus: 204,
  });

  console.log(`CORS — origines autorisées : ${allowedOrigins().join(', ')}`);

  app.use(securityHeaders);
  // `csrfProtection` ignore GET/HEAD/OPTIONS : le preflight passe librement.
  app.use(csrfProtection);

  // Activation de la validation globale (Point 7.1)
  app.useGlobalPipes(
    new ValidationPipe({
      // Supprime les champs envoyés qui ne sont pas dans le DTO (Sécurité)
      whitelist: true,
      // Rejette la requête si des champs inconnus sont envoyés
      forbidNonWhitelisted: true,
      // Transforme automatiquement les types (ex: string en number)
      transform: true,
    }),
  );

  // Gestion des ports via variable d'environnement ou 3000 par défaut
  const port = process.env.PORT ?? 3000;
  await app.listen(port);

  console.log(`🚀 Application is running on: http://localhost:${port}`);
}
bootstrap();
