/**
 * T-5.11 — câblage du module de traitement avec la qualification.
 *
 * Vérifie que `ProcessingModule` (qui importe `QualificationModule` pour
 * déclencher la qualification automatique) se compile dans un vrai conteneur
 * Nest et que `QualificationService` y est bien disponible. Un test unitaire de
 * service ne détecterait pas une erreur de DI.
 */
describe('T-5.11 — module de traitement (câblage Nest)', () => {
  it('compile avec ProcessingService et QualificationService injectés', async () => {
    process.env.JWT_SECRET = 't511-module-secret-'.padEnd(48, 'z');

    const { Test } = require('@nestjs/testing');
    const { CommonModule } = require('../../common/common.module');
    const { ProcessingModule } = require('../processing.module');
    const { ProcessingService } = require('../processing.service');
    const {
      QualificationService,
    } = require('../../qualification/qualification.service');

    const moduleRef = await Test.createTestingModule({
      imports: [CommonModule, ProcessingModule],
    }).compile();

    expect(moduleRef.get(ProcessingService)).toBeDefined();
    expect(moduleRef.get(QualificationService)).toBeDefined();

    await moduleRef.close();
  }, 15000);
});
