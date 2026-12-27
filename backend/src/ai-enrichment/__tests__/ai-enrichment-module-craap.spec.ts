/**
 * A2 / B2 — câblage Nest du module d'enrichissement avec QualificationModule.
 * Vérifie la résolution DI de `CraapPipelineBridgeService` et `TaggingService`
 * sans démarrer `onModuleInit` (aucune base requise).
 */
describe('A2/B2 — AiEnrichmentModule (câblage Nest)', () => {
  it('résout CraapPipelineBridgeService et TaggingService', async () => {
    process.env.JWT_SECRET = 't511-module-secret-'.padEnd(48, 'z');

    const { Test } = require('@nestjs/testing');
    const { CommonModule } = require('../../common/common.module');
    const { AiEnrichmentModule } = require('../ai-enrichment.module');
    const { AiEnrichmentService } = require('../ai-enrichment.service');
    const {
      CraapPipelineBridgeService,
    } = require('../../qualification/craap/craap-pipeline-bridge.service');
    const { TaggingService } = require('../../qualification/tagging/tagging.service');

    const moduleRef = await Test.createTestingModule({
      imports: [CommonModule, AiEnrichmentModule],
    }).compile();

    expect(moduleRef.get(AiEnrichmentService)).toBeDefined();
    expect(moduleRef.get(CraapPipelineBridgeService)).toBeDefined();
    expect(moduleRef.get(TaggingService)).toBeDefined();

    await moduleRef.close();
  }, 30000);
});
