import { NotFoundException } from '@nestjs/common';
import { CraapPipelineBridgeService } from '../craap-pipeline-bridge.service';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const ITEM_ID = '22222222-2222-4222-8222-222222222222';
const OWNER_ID = '33333333-3333-4333-8333-333333333333';
const ORG_ID = '55555555-5555-4555-8555-555555555555';

function makeSignals(overrides: Record<string, any> = {}) {
  return {
    projectId: PROJECT_ID,
    processedItemId: ITEM_ID,
    currency: {
      dimension: 'currency',
      status: 'KNOWN',
      score: 2,
      rationale: 'Publication récente',
      origin: 'RULE',
      anchors: [],
      unknowns: [],
      limitations: [],
      signals: ['ProcessedItem.published_at'],
      profile: null,
      qualificationId: null,
      rulesetVersion: 'craap-deterministic-v1',
    },
    relevance: {
      dimension: 'relevance',
      status: 'KNOWN',
      score: 2,
      rationale: 'Qualification KEEP',
      origin: 'RULE',
      anchors: [],
      unknowns: [],
      limitations: [],
      signals: ['DocumentQualification'],
      profile: null,
      qualificationId: 'qual-1',
      rulesetVersion: 'craap-deterministic-v1',
    },
    qualificationId: 'qual-1',
    unknowns: [],
    limitations: [],
    rulesetVersion: 'craap-deterministic-v1',
    currencyProfilesVersion: 'currency-profiles-v1',
    ...overrides,
  };
}

describe('CraapPipelineBridgeService (A1 / A2)', () => {
  let prisma: any;
  let signals: any;
  let craap: any;
  let bridge: CraapPipelineBridgeService;

  beforeEach(() => {
    prisma = {
      project: {
        findUnique: jest.fn().mockResolvedValue({
          owner_user_id: OWNER_ID,
          organisation_id: null,
        }),
      },
      membreOrganisation: { findFirst: jest.fn() },
    };
    signals = { computeSignals: jest.fn().mockResolvedValue(makeSignals()) };
    craap = {
      createEvaluation: jest.fn().mockResolvedValue({
        created: true,
        evaluation: { id: 'eval-1' },
      }),
      getEffectiveEvaluation: jest.fn(),
    };
    bridge = new CraapPipelineBridgeService(prisma, signals, craap);
  });

  describe('A1 — evaluateAfterQualification', () => {
    it('réutilise computeSignals + createEvaluation avec le propriétaire résolu', async () => {
      const result = await bridge.evaluateAfterQualification(PROJECT_ID, ITEM_ID);

      expect(result).toEqual({ created: true, evaluationId: 'eval-1' });
      expect(signals.computeSignals).toHaveBeenCalledWith(PROJECT_ID, ITEM_ID);
      expect(prisma.project.findUnique).toHaveBeenCalledWith({
        where: { id: PROJECT_ID },
        select: { owner_user_id: true, organisation_id: true },
      });
      expect(craap.createEvaluation).toHaveBeenCalledTimes(1);
      const [payload, actor] = craap.createEvaluation.mock.calls[0];
      expect(actor).toBe(OWNER_ID);
      expect(payload.projectId).toBe(PROJECT_ID);
      expect(payload.processedItemId).toBe(ITEM_ID);
      expect(payload.qualificationId).toBe('qual-1');
      expect(payload.rulesetVersion).toBe('craap-deterministic-v1');
      expect(payload.origin).toBeUndefined();
      expect(payload.currency).toEqual({
        status: 'KNOWN',
        score: 2,
        rationale: 'Publication récente',
        origin: 'RULE',
      });
      expect(payload.relevance).toEqual({
        status: 'KNOWN',
        score: 2,
        rationale: 'Qualification KEEP',
        origin: 'RULE',
      });
    });

    it('laisse authority, accuracy et purpose en UNKNOWN sans score inventé', async () => {
      await bridge.evaluateAfterQualification(PROJECT_ID, ITEM_ID);
      const [payload] = craap.createEvaluation.mock.calls[0];

      for (const name of ['authority', 'accuracy', 'purpose']) {
        expect(payload[name].status).toBe('UNKNOWN');
        expect(payload[name].score).toBeNull();
        expect(payload[name].origin).toBe('RULE');
        expect(payload[name].rationale).toContain('aucun score inventé');
      }
    });

    it('propage les signaux UNKNOWN sans les transformer en KNOWN', async () => {
      const generated = makeSignals();
      generated.currency.status = 'UNKNOWN';
      generated.currency.score = null;
      generated.relevance.status = 'UNKNOWN';
      generated.relevance.score = null;
      generated.qualificationId = null;
      generated.unknowns = ['currency_published_at_missing'];
      generated.limitations = ['Fraîcheur non établie'];
      signals.computeSignals.mockResolvedValue(generated);

      await bridge.evaluateAfterQualification(PROJECT_ID, ITEM_ID);
      const [payload] = craap.createEvaluation.mock.calls[0];
      expect(payload.currency.status).toBe('UNKNOWN');
      expect(payload.currency.score).toBeNull();
      expect(payload.relevance.status).toBe('UNKNOWN');
      expect(payload.relevance.score).toBeNull();
      expect(payload.qualificationId).toBeNull();
      expect(payload.unknowns).toContain('currency_published_at_missing');
      expect(payload.limitations).toContain('Fraîcheur non établie');
    });

    it('résout le propriétaire actif de l’organisation pour un projet organisationnel', async () => {
      prisma.project.findUnique.mockResolvedValue({
        owner_user_id: null,
        organisation_id: ORG_ID,
      });
      prisma.membreOrganisation.findFirst.mockResolvedValue({ user_id: OWNER_ID });

      const result = await bridge.evaluateAfterQualification(PROJECT_ID, ITEM_ID);

      expect(prisma.membreOrganisation.findFirst).toHaveBeenCalledWith({
        where: {
          organisation_id: ORG_ID,
          role: 'PROPRIETAIRE',
          statut: 'ACTIF',
        },
        select: { user_id: true },
      });
      expect(result).toEqual({ created: true, evaluationId: 'eval-1' });
      expect(craap.createEvaluation.mock.calls[0][1]).toBe(OWNER_ID);
    });

    it('ne crée aucun acteur fictif si ni propriétaire individuel ni propriétaire d’organisation actif', async () => {
      prisma.project.findUnique.mockResolvedValue({
        owner_user_id: null,
        organisation_id: ORG_ID,
      });
      prisma.membreOrganisation.findFirst.mockResolvedValue(null);
      const result = await bridge.evaluateAfterQualification(PROJECT_ID, ITEM_ID);

      expect(result).toEqual({ created: false, skippedReason: 'OWNER_MISSING' });
      expect(signals.computeSignals).not.toHaveBeenCalled();
      expect(craap.createEvaluation).not.toHaveBeenCalled();
    });

    it('laisse remonter une erreur d’isolation projet', async () => {
      signals.computeSignals.mockRejectedValue(new NotFoundException('hors périmètre'));
      await expect(
        bridge.evaluateAfterQualification(PROJECT_ID, ITEM_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(craap.createEvaluation).not.toHaveBeenCalled();
    });

    it('ne duplique pas si CraapService renvoie created=false (idempotence)', async () => {
      craap.createEvaluation.mockResolvedValue({
        created: false,
        evaluation: { id: 'eval-1' },
      });
      const result = await bridge.evaluateAfterQualification(PROJECT_ID, ITEM_ID);
      expect(result).toEqual({ created: false, evaluationId: 'eval-1' });
      expect(craap.createEvaluation).toHaveBeenCalledTimes(1);
    });
  });

  describe('A2 — getEffectiveContextHint', () => {
    function effective(overrides: Record<string, any> = {}) {
      return {
        state: 'NO_REVIEWS',
        effectiveEvaluation: {
          currency_status: 'KNOWN',
          relevance_status: 'KNOWN',
          authority_status: 'UNKNOWN',
          accuracy_status: 'UNKNOWN',
          purpose_status: 'NOT_APPLICABLE',
          limitations: ['Fraîcheur non établie'],
        },
        ...overrides,
      };
    }

    it('lit l’évaluation effective avec le propriétaire et expose l’incertitude NO_REVIEWS (aucune dim inventée)', async () => {
      craap.getEffectiveEvaluation.mockResolvedValue(
        effective({ effectiveEvaluation: null }),
      );
      const hint = await bridge.getEffectiveContextHint(PROJECT_ID, ITEM_ID);

      expect(craap.getEffectiveEvaluation).toHaveBeenCalledWith(
        PROJECT_ID,
        ITEM_ID,
        OWNER_ID,
      );
      expect(hint).toEqual({
        processedItemId: ITEM_ID,
        state: 'NO_REVIEWS',
        unknownDimensions: [],
        limitations: [],
        uncertainty: true,
      });
      expect(JSON.stringify(hint)).not.toMatch(/score|relevance_score|weight/);
    });

    it('lève l’incertitude après une revue humaine VALIDATED et lit les dimensions UNKNOWN', async () => {
      craap.getEffectiveEvaluation.mockResolvedValue(effective({ state: 'VALIDATED' }));
      const hint = await bridge.getEffectiveContextHint(PROJECT_ID, ITEM_ID);
      expect(hint?.uncertainty).toBe(false);
      expect(hint?.state).toBe('VALIDATED');
      expect(hint?.unknownDimensions).toEqual(['authority', 'accuracy']);
      expect(hint?.limitations).toEqual(['Fraîcheur non établie']);
    });

    it('conserve l’incertitude sur REJECTED ou problème de résolution A9/C2', async () => {
      craap.getEffectiveEvaluation.mockResolvedValue(
        effective({ state: 'REJECTED', effectiveEvaluation: null }),
      );
      let hint = await bridge.getEffectiveContextHint(PROJECT_ID, ITEM_ID);
      expect(hint?.uncertainty).toBe(true);
      expect(hint?.limitations).toEqual([]);

      craap.getEffectiveEvaluation.mockResolvedValue(
        effective({ state: 'CORRECTED', resolutionIssue: 'INVALID_REFERENCE' }),
      );
      hint = await bridge.getEffectiveContextHint(PROJECT_ID, ITEM_ID);
      expect(hint?.uncertainty).toBe(true);
      expect(hint?.resolutionIssue).toBe('INVALID_REFERENCE');
    });

    it('renvoie null sans propriétaire ni lecture possible', async () => {
      prisma.project.findUnique.mockResolvedValue(null);
      expect(await bridge.getEffectiveContextHint(PROJECT_ID, ITEM_ID)).toBeNull();
      expect(craap.getEffectiveEvaluation).not.toHaveBeenCalled();
    });
  });
});
