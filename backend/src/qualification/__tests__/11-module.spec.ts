/**
 * Test 11 — câblage du module de qualification (sans base, sans HTTP).
 *
 * Vérifie qu'avec `CommonModule` (global) le module se compile réellement dans
 * un conteneur Nest : controller enregistré et dépendances injectables. Un test
 * de service seul ne détecterait pas une erreur de DI ou de provider manquant.
 */
describe('11. Module de qualification (câblage Nest)', () => {
  it('compile avec le controller et le service injectés', async () => {
    process.env.JWT_SECRET = 't11-test-secret-'.padEnd(48, 'x');

    // Import dynamique : `JwtModule.register` lit le secret à l'évaluation du
    // décorateur, donc la variable doit être définie avant le require.
    const { Test } = require('@nestjs/testing');
    const { CommonModule } = require('../../common/common.module');
    const { QualificationModule } = require('../qualification.module');
    const { QualificationService } = require('../qualification.service');
    const { QualificationController } = require('../qualification.controller');
    const { OrgAccessService } = require('../../common/org-access.service');

    const moduleRef = await Test.createTestingModule({
      imports: [CommonModule, QualificationModule],
    }).compile();

    expect(moduleRef.get(QualificationService)).toBeDefined();
    expect(moduleRef.get(QualificationController)).toBeDefined();
    expect(moduleRef.get(OrgAccessService)).toBeDefined();

    await moduleRef.close();
  });
});
