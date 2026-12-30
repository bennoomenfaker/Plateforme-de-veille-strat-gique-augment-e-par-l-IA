import { randomBytes } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';

/** Garde-fou : l'application entière doit pouvoir résoudre ses dépendances. */
describe('Démarrage de l’application', () => {
  it('résout toutes les dépendances de AppModule', async () => {
    // Secret jetable généré, posé avant le chargement des modules.
    process.env.JWT_SECRET ||= randomBytes(48).toString('hex');
    const { AppModule } = await import('../app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({})
      .compile();
    try {
      expect(moduleRef).toBeDefined();
    } finally {
      await moduleRef.close();
    }
  }, 60_000);
});
