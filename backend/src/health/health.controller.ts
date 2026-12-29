import { Controller, Get } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';

/**
 * CH-9 — Healthchecks d’exploitation.
 *  - GET /health/live  : le processus répond (aucune dépendance externe).
 *  - GET /health/ready : base joignable + stockage sain.
 * Réponses volontairement sobres (aucun secret, aucun détail interne) ;
 * le statut HTTP reste 200 avec `ok:false` pour laisser l’orchestrateur
 * décider, sauf indisponibilité totale du processus.
 */
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  @Get('live')
  live() {
    return { ok: true, status: 'live', timestamp: new Date().toISOString() };
  }

  @Get('ready')
  async ready() {
    const started = Date.now();
    let database = false;
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      database = true;
    } catch {
      database = false;
    }
    let storageOk = false;
    let storageProvider: string | null = null;
    try {
      const h: any = await this.storage.healthCheck();
      storageOk = h?.ok === true;
      storageProvider = h?.provider ?? null;
    } catch {
      storageOk = false;
    }
    return {
      ok: database && storageOk,
      status: database && storageOk ? 'ready' : 'not_ready',
      checks: {
        database: database ? 'up' : 'down',
        storage: storageOk ? 'up' : 'down',
        storage_provider: storageProvider,
      },
      latency_ms: Date.now() - started,
      timestamp: new Date().toISOString(),
    };
  }
}
