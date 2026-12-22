import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { CraapService } from '../craap.service';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const ITEM_ID = '22222222-2222-4222-8222-222222222222';
const QUALIF_ID = '33333333-3333-4333-8333-333333333333';
const EVAL_A = '44444444-4444-4444-8444-444444444441';
const EVAL_B = '44444444-4444-4444-8444-444444444442';
const EVAL_C = '44444444-4444-4444-8444-444444444443';
const EVAL_X = '44444444-4444-4444-8444-444444444449';
const USER_ID = '55555555-5555-4555-8555-555555555551';
const OTHER_USER_ID = '55555555-5555-4555-8555-555555555552';
const IDEM_KEY = 'idem-key-0001';

const SOURCE = {
  id: ITEM_ID,
  title: 'Titre du document',
  content_clean: 'Texte présent dans le document source.',
  content_excerpt: null,
  published_at: new Date('2026-01-15T00:00:00.000Z'),
  raw_item: { hash: 'raw-hash-1' },
  project: { monitoring_type: 'STRATEGIC' },
};

const QUALIFICATION_ROW = {
  id: QUALIF_ID,
  project_id: PROJECT_ID,
  processed_item_id: ITEM_ID,
  decision: 'KEEP',
  config_hash: 'qualif-hash-1',
  config_version: 1,
  evaluated_at: new Date('2026-02-01T00:00:00.000Z'),
};

function validDimension(overrides: Record<string, unknown> = {}) {
  return {
    status: 'KNOWN',
    score: 1,
    rationale: 'Raison valide.',
    origin: 'RULE',
    anchors: [{ field: 'content_clean', quote: 'Texte présent dans le document' }],
    ...overrides,
  };
}

function validEvaluation(overrides: Record<string, unknown> = {}) {
  return {
    projectId: PROJECT_ID,
    processedItemId: ITEM_ID,
    qualificationId: QUALIF_ID,
    currency: validDimension({ status: 'UNKNOWN', score: null, anchors: [] }),
    relevance: validDimension({ status: 'KNOWN', score: 2 }),
    authority: validDimension({ status: 'NOT_APPLICABLE', score: null, anchors: [] }),
    accuracy: validDimension({ status: 'KNOWN', score: 0 }),
    purpose: validDimension({ status: 'KNOWN', score: 1 }),
    unknowns: [],
    limitations: [],
    rulesetVersion: 'craap-rules-v1',
    promptVersion: null,
    modelUsed: null,
    llmRawResponse: null,
    ...overrides,
  };
}

function evaluationRow(id: string, overrides: Record<string, any> = {}): any {
  const input: any = { ...validEvaluation(), ...overrides };
  const dim = (name: string) => {
    const d = input[name];
    return {
      [`${name}_status`]: d.status,
      [`${name}_score`]: d.score,
      [`${name}_rationale`]: d.rationale,
      [`${name}_origin`]: d.origin,
      [`${name}_anchors`]: d.anchors ?? null,
    };
  };
  return {
    id,
    project_id: PROJECT_ID,
    processed_item_id: ITEM_ID,
    qualification_id: input.qualificationId ?? null,
    ...dim('currency'),
    ...dim('relevance'),
    ...dim('authority'),
    ...dim('accuracy'),
    ...dim('purpose'),
    unknowns: [],
    limitations: [],
    origin: input.origin ?? 'PROPOSED_RULE',
    input_fingerprint: input.inputFingerprint ?? 'rule:sha256:mock',
    ruleset_version: input.rulesetVersion,
    prompt_version: null,
    model_used: null,
    llm_raw_response: null,
    config_snapshot: null,
    config_snapshot_v2: null,
    created_at: new Date('2026-12-18T10:00:00.000Z'),
  };
}

function reviewRow(
  id: string,
  createdAt: string,
  overrides: Record<string, any> = {},
) {
  return {
    id,
    project_id: PROJECT_ID,
    processed_item_id: ITEM_ID,
    craap_evaluation_id: EVAL_A,
    action: 'VALIDATED',
    reviewer_user_id: USER_ID,
    comment: null,
    idempotency_key: `idem-${id}`,
    corrected_evaluation_id: null,
    created_at: new Date(createdAt),
    ...overrides,
  };
}

describe('CraapService A9 — état effectif et politique multi-reviews', () => {
  let prisma: any;
  let tx: any;
  let orgAccess: any;
  let service: CraapService;
  let scopeRows: any[];

  beforeEach(() => {
    tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      processedItem: { findFirst: jest.fn().mockResolvedValue(SOURCE) },
      documentQualification: {
        findFirst: jest.fn().mockResolvedValue(QUALIFICATION_ROW),
        findUnique: jest.fn().mockResolvedValue(QUALIFICATION_ROW),
      },
      craapEvaluation: { findUnique: jest.fn(), create: jest.fn(), findFirst: jest.fn(), findMany: jest.fn() },
      craapEvaluationReview: { findUnique: jest.fn(), create: jest.fn(), findMany: jest.fn() },
    };
    prisma = {
      $transaction: jest.fn(async (cb: any) => cb(tx)),
      craapEvaluation: { findFirst: jest.fn(), findMany: jest.fn(), findUnique: jest.fn() },
      craapEvaluationReview: { findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn() },
      processedItem: { findFirst: jest.fn().mockResolvedValue(SOURCE) },
    };
    orgAccess = {
      assertProjectRead: jest.fn().mockResolvedValue({
        project: { owner_user_id: 'owner' },
        orgRole: 'PROPRIETAIRE',
        canWrite: true,
      }),
      assertProjectWrite: jest.fn().mockResolvedValue({
        project: { owner_user_id: 'owner' },
        orgRole: 'PROPRIETAIRE',
        canWrite: true,
      }),
    };
    service = new CraapService(prisma, orgAccess);

    const known: Record<string, any> = {
      [EVAL_A]: { id: EVAL_A, project_id: PROJECT_ID, processed_item_id: ITEM_ID, origin: 'PROPOSED_RULE' },
      [EVAL_B]: { id: EVAL_B, project_id: PROJECT_ID, processed_item_id: ITEM_ID, origin: 'HUMAN_CORRECTION' },
      [EVAL_C]: { id: EVAL_C, project_id: PROJECT_ID, processed_item_id: ITEM_ID, origin: 'HUMAN_CORRECTION' },
    };
    scopeRows = [known[EVAL_A], known[EVAL_B], known[EVAL_C]];
    prisma.craapEvaluation.findMany.mockImplementation(async (args: any) => {
      const where = args?.where ?? {};
      if (where.id && Array.isArray(where.id.in)) {
        return where.id.in.map((id: string) => known[id]).filter(Boolean);
      }
      return scopeRows;
    });
    prisma.craapEvaluation.findUnique.mockImplementation(async (args: any) => {
      const id = args?.where?.id;
      return id ? evaluationRow(String(id), { origin: String(id) === EVAL_A ? 'PROPOSED_RULE' : 'HUMAN_CORRECTION' }) : null;
    });
  });

  function mockTargetEvaluation(originFilter = 'HUMAN_CORRECTION') {
    tx.craapEvaluation.findFirst.mockImplementation(async (args: any) => {
      const where = args?.where ?? {};
      if (where.origin === originFilter) {
        return { id: where.id };
      }
      return { id: EVAL_A, project_id: PROJECT_ID, processed_item_id: ITEM_ID };
    });
  }

  function mockReplacedBy(replacementId: string | null) {
    tx.craapEvaluationReview.findMany.mockResolvedValue(
      replacementId
        ? [{ corrected_evaluation_id: replacementId }]
        : [],
    );
  }

  // --- R1 / R2 / R6 : lecture de l'état effectif ---

  it('1. aucune review : NO_REVIEWS, aucune évaluation effective, lecture seule', async () => {
    prisma.craapEvaluationReview.findMany.mockResolvedValue([]);
    const res = await service.getEffectiveEvaluation(PROJECT_ID, ITEM_ID, USER_ID);
    expect(res.state).toBe('NO_REVIEWS');
    expect(res.effectiveEvaluation).toBeNull();
    expect(res.effectiveEvaluationId).toBeNull();
    expect(res.latestReview).toBeNull();
    expect(res.reviews).toEqual([]);
    expect(res.originEvaluationId).toBeNull();
    expect(res.correctedEvaluationId).toBeNull();
    expect(res.resolutionIssue).toBeNull();
    expect(prisma.craapEvaluationReview.create).not.toHaveBeenCalled();
    expect(prisma.craapEvaluationReview.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
      }),
    );
  });

  it('2. VALIDATED : l’évaluation ciblée devient effective', async () => {
    prisma.craapEvaluationReview.findMany.mockResolvedValue([
      reviewRow('r1', '2026-12-18T10:00:00.000Z', { action: 'VALIDATED' }),
    ]);
    prisma.craapEvaluation.findFirst.mockResolvedValue(evaluationRow(EVAL_A));
    const res = await service.getEffectiveEvaluation(PROJECT_ID, ITEM_ID, USER_ID);
    expect(res.state).toBe('VALIDATED');
    expect(res.effectiveEvaluationId).toBe(EVAL_A);
    expect((res.effectiveEvaluation as any).id).toBe(EVAL_A);
    expect(res.originEvaluationId).toBe(EVAL_A);
    expect(res.correctedEvaluationId).toBeNull();
    expect(res.resolutionIssue).toBeNull();
  });

  it('3. REJECTED après VALIDATED : aucune évaluation effective', async () => {
    prisma.craapEvaluationReview.findMany.mockResolvedValue([
      reviewRow('r1', '2026-12-18T10:00:00.000Z', { action: 'VALIDATED' }),
      reviewRow('r2', '2026-12-18T11:00:00.000Z', {
        action: 'REJECTED',
        comment: 'motif',
      }),
    ]);
    const res = await service.getEffectiveEvaluation(PROJECT_ID, ITEM_ID, USER_ID);
    expect(res.state).toBe('REJECTED');
    expect(res.effectiveEvaluationId).toBeNull();
    expect(res.effectiveEvaluation).toBeNull();
    expect((res.latestReview as any).id).toBe('r2');
    expect(res.reviews).toHaveLength(2);
    expect(prisma.craapEvaluation.findFirst).not.toHaveBeenCalled();
  });

  it('4. VALIDATED après REJECTED : réactivation de l’évaluation courante', async () => {
    prisma.craapEvaluationReview.findMany.mockResolvedValue([
      reviewRow('r1', '2026-12-18T10:00:00.000Z', {
        action: 'REJECTED',
        comment: 'motif',
      }),
      reviewRow('r2', '2026-12-18T11:00:00.000Z', { action: 'VALIDATED' }),
    ]);
    prisma.craapEvaluation.findFirst.mockResolvedValue(evaluationRow(EVAL_A));
    const res = await service.getEffectiveEvaluation(PROJECT_ID, ITEM_ID, USER_ID);
    expect(res.state).toBe('VALIDATED');
    expect(res.effectiveEvaluationId).toBe(EVAL_A);
    expect(res.reviews).toHaveLength(2);
  });

  it('5. CORRECTED : l’évaluation corrigée devient effective', async () => {
    prisma.craapEvaluationReview.findMany.mockResolvedValue([
      reviewRow('r1', '2026-12-18T10:00:00.000Z', { action: 'VALIDATED' }),
      reviewRow('r2', '2026-12-18T11:00:00.000Z', {
        action: 'CORRECTED',
        comment: 'fix',
        craap_evaluation_id: EVAL_A,
        corrected_evaluation_id: EVAL_B,
      }),
    ]);
    prisma.craapEvaluation.findFirst.mockResolvedValue(evaluationRow(EVAL_B, { origin: 'HUMAN_CORRECTION' }));
    const res = await service.getEffectiveEvaluation(PROJECT_ID, ITEM_ID, USER_ID);
    expect(res.state).toBe('CORRECTED');
    expect(res.effectiveEvaluationId).toBe(EVAL_B);
    expect((res.effectiveEvaluation as any).id).toBe(EVAL_B);
    expect(res.originEvaluationId).toBe(EVAL_A);
    expect(res.correctedEvaluationId).toBe(EVAL_B);
    expect(res.resolutionIssue).toBeNull();
  });

  it('6. VALIDATED sur l’évaluation corrigée : l’évaluation corrigée reste effective', async () => {
    prisma.craapEvaluationReview.findMany.mockResolvedValue([
      reviewRow('r1', '2026-12-18T10:00:00.000Z', { action: 'VALIDATED' }),
      reviewRow('r2', '2026-12-18T11:00:00.000Z', {
        action: 'CORRECTED',
        comment: 'fix',
        craap_evaluation_id: EVAL_A,
        corrected_evaluation_id: EVAL_B,
      }),
      reviewRow('r3', '2026-12-18T12:00:00.000Z', {
        action: 'VALIDATED',
        craap_evaluation_id: EVAL_B,
      }),
    ]);
    prisma.craapEvaluation.findFirst.mockResolvedValue(evaluationRow(EVAL_B, { origin: 'HUMAN_CORRECTION' }));
    const res = await service.getEffectiveEvaluation(PROJECT_ID, ITEM_ID, USER_ID);
    expect(res.state).toBe('VALIDATED');
    expect(res.effectiveEvaluationId).toBe(EVAL_B);
    expect(res.originEvaluationId).toBe(EVAL_B);
    expect(res.correctedEvaluationId).toBeNull();
  });

  it('C10 : égalité de created_at, départage par id', async () => {
    const sameTime = '2026-12-18T10:00:00.000Z';
    prisma.craapEvaluationReview.findMany.mockResolvedValue([
      reviewRow('aaa', sameTime, { action: 'REJECTED', comment: 'rejet' }),
      reviewRow('zzz', sameTime, { action: 'VALIDATED' }),
    ]);
    const res = await service.getEffectiveEvaluation(PROJECT_ID, ITEM_ID, USER_ID);
    expect(res.reviews.map((r: any) => r.id)).toEqual(['aaa', 'zzz']);
    expect(res.state).toBe('VALIDATED');
    expect((res.latestReview as any).id).toBe('zzz');
  });

  it('C2 : chaîne A -> B -> C, C effective sans anomalie', async () => {
    prisma.craapEvaluationReview.findMany.mockResolvedValue([
      reviewRow('r1', '2026-12-18T10:00:00.000Z', {
        action: 'CORRECTED',
        craap_evaluation_id: EVAL_A,
        corrected_evaluation_id: EVAL_B,
      }),
      reviewRow('r2', '2026-12-18T11:00:00.000Z', {
        action: 'CORRECTED',
        craap_evaluation_id: EVAL_B,
        corrected_evaluation_id: EVAL_C,
      }),
    ]);
    prisma.craapEvaluation.findFirst.mockResolvedValue(evaluationRow(EVAL_C, { origin: 'HUMAN_CORRECTION' }));
    const res = await service.getEffectiveEvaluation(PROJECT_ID, ITEM_ID, USER_ID);
    expect(res.state).toBe('CORRECTED');
    expect(res.effectiveEvaluationId).toBe(EVAL_C);
    expect(res.originEvaluationId).toBe(EVAL_B);
    expect(res.correctedEvaluationId).toBe(EVAL_C);
    expect(res.resolutionIssue).toBeNull();
    expect(res.resolutionDetail).toBeNull();
  });

  it('C2 : created_at identiques sur R1/R2, la marche atteint quand même C', async () => {
    const sameTime = '2026-12-18T10:00:00.000Z';
    prisma.craapEvaluationReview.findMany.mockResolvedValue([
      reviewRow('r1', sameTime, {
        action: 'CORRECTED',
        craap_evaluation_id: EVAL_A,
        corrected_evaluation_id: EVAL_B,
      }),
      reviewRow('r2', sameTime, {
        action: 'CORRECTED',
        craap_evaluation_id: EVAL_B,
        corrected_evaluation_id: EVAL_C,
      }),
    ]);
    prisma.craapEvaluation.findFirst.mockResolvedValue(evaluationRow(EVAL_C, { origin: 'HUMAN_CORRECTION' }));
    const res = await service.getEffectiveEvaluation(PROJECT_ID, ITEM_ID, USER_ID);
    expect(res.effectiveEvaluationId).toBe(EVAL_C);
  });

  it('C2 : cycle A -> B -> A détecté, aucune évaluation effective', async () => {
    scopeRows = [
      { id: EVAL_A, project_id: PROJECT_ID, processed_item_id: ITEM_ID, origin: 'HUMAN_CORRECTION' },
      { id: EVAL_B, project_id: PROJECT_ID, processed_item_id: ITEM_ID, origin: 'HUMAN_CORRECTION' },
    ];
    prisma.craapEvaluationReview.findMany.mockResolvedValue([
      reviewRow('r1', '2026-12-18T10:00:00.000Z', {
        action: 'CORRECTED',
        craap_evaluation_id: EVAL_A,
        corrected_evaluation_id: EVAL_B,
      }),
      reviewRow('r2', '2026-12-18T11:00:00.000Z', {
        action: 'CORRECTED',
        craap_evaluation_id: EVAL_B,
        corrected_evaluation_id: EVAL_A,
      }),
    ]);
    const res = await service.getEffectiveEvaluation(PROJECT_ID, ITEM_ID, USER_ID);
    expect(res.resolutionIssue).toBe('CYCLE');
    expect(res.effectiveEvaluationId).toBeNull();
  });

  it('C2 : cible MISSING => INVALID_REFERENCE/MISSING', async () => {
    prisma.craapEvaluationReview.findMany.mockResolvedValue([
      reviewRow('r1', '2026-12-18T10:00:00.000Z', {
        action: 'CORRECTED',
        craap_evaluation_id: EVAL_A,
        corrected_evaluation_id: EVAL_X,
      }),
    ]);
    const res = await service.getEffectiveEvaluation(PROJECT_ID, ITEM_ID, USER_ID);
    expect(res.resolutionIssue).toBe('INVALID_REFERENCE');
    expect(res.resolutionDetail).toBe('MISSING');
    expect(res.effectiveEvaluationId).toBeNull();
  });

  it('C2 : cible OUT_OF_SCOPE => INVALID_REFERENCE/OUT_OF_SCOPE', async () => {
    scopeRows = [];
    prisma.craapEvaluation.findMany.mockImplementation(async (args: any) => {
      const where = args?.where ?? {};
      if (where.id && Array.isArray(where.id.in)) {
        return [{
          id: EVAL_B,
          project_id: PROJECT_ID,
          processed_item_id: '22222222-2222-4222-8222-222222222229',
          origin: 'HUMAN_CORRECTION',
        }];
      }
      return [];
    });
    prisma.craapEvaluationReview.findMany.mockResolvedValue([
      reviewRow('r1', '2026-12-18T10:00:00.000Z', {
        action: 'CORRECTED',
        craap_evaluation_id: EVAL_A,
        corrected_evaluation_id: EVAL_B,
      }),
    ]);
    const res = await service.getEffectiveEvaluation(PROJECT_ID, ITEM_ID, USER_ID);
    expect(res.resolutionIssue).toBe('INVALID_REFERENCE');
    expect(res.resolutionDetail).toBe('OUT_OF_SCOPE');
  });

  it('C2 : cible BAD_ORIGIN => INVALID_REFERENCE/BAD_ORIGIN', async () => {
    scopeRows = [
      { id: EVAL_A, project_id: PROJECT_ID, processed_item_id: ITEM_ID, origin: 'PROPOSED_RULE' },
      { id: EVAL_B, project_id: PROJECT_ID, processed_item_id: ITEM_ID, origin: 'PROPOSED_RULE' },
    ];
    prisma.craapEvaluationReview.findMany.mockResolvedValue([
      reviewRow('r1', '2026-12-18T10:00:00.000Z', {
        action: 'CORRECTED',
        craap_evaluation_id: EVAL_A,
        corrected_evaluation_id: EVAL_B,
      }),
    ]);
    const res = await service.getEffectiveEvaluation(PROJECT_ID, ITEM_ID, USER_ID);
    expect(res.resolutionIssue).toBe('INVALID_REFERENCE');
    expect(res.resolutionDetail).toBe('BAD_ORIGIN');
  });

  it('C2 : deux arêtes sur le même origin, la dernière est retenue, l’autre est diagnostiquée', async () => {
    scopeRows = [
      { id: EVAL_A, project_id: PROJECT_ID, processed_item_id: ITEM_ID, origin: 'PROPOSED_RULE' },
      { id: EVAL_B, project_id: PROJECT_ID, processed_item_id: ITEM_ID, origin: 'HUMAN_CORRECTION' },
      { id: EVAL_C, project_id: PROJECT_ID, processed_item_id: ITEM_ID, origin: 'HUMAN_CORRECTION' },
    ];
    prisma.craapEvaluationReview.findMany.mockResolvedValue([
      reviewRow('r1', '2026-12-18T10:00:00.000Z', {
        action: 'CORRECTED',
        craap_evaluation_id: EVAL_A,
        corrected_evaluation_id: EVAL_B,
      }),
      reviewRow('r2', '2026-12-18T11:00:00.000Z', {
        action: 'CORRECTED',
        craap_evaluation_id: EVAL_A,
        corrected_evaluation_id: EVAL_C,
      }),
    ]);
    prisma.craapEvaluation.findFirst.mockResolvedValue(evaluationRow(EVAL_C, { origin: 'HUMAN_CORRECTION' }));
    const res = await service.getEffectiveEvaluation(PROJECT_ID, ITEM_ID, USER_ID);
    expect(res.effectiveEvaluationId).toBe(EVAL_C);
    expect(res.supersededEdges).toEqual([
      expect.objectContaining({ originId: EVAL_A, targetId: EVAL_B }),
    ]);
  });

  it('getEffectiveEvaluation applique le RBAC lecture avant tout accès DB', async () => {
    orgAccess.assertProjectRead.mockRejectedValue(new ForbiddenException('refus'));
    await expect(
      service.getEffectiveEvaluation(PROJECT_ID, ITEM_ID, USER_ID),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.craapEvaluationReview.findMany).not.toHaveBeenCalled();
  });

  it('getEffectiveEvaluation refuse un document hors projet', async () => {
    prisma.processedItem.findFirst.mockResolvedValue(null);
    await expect(
      service.getEffectiveEvaluation(PROJECT_ID, ITEM_ID, USER_ID),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.craapEvaluationReview.findMany).not.toHaveBeenCalled();
  });

  // --- R3 / R4 : évaluation remplacée ---

  it('7. VALIDATED sur l’original après correction : refusé 409', async () => {
    mockTargetEvaluation();
    mockReplacedBy(EVAL_B);
    tx.craapEvaluationReview.findUnique.mockResolvedValue(null);

    await expect(
      service.createReview(
        {
          projectId: PROJECT_ID,
          processedItemId: ITEM_ID,
          craapEvaluationId: EVAL_A,
          action: 'VALIDATED',
          idempotencyKey: IDEM_KEY,
        },
        USER_ID,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(tx.craapEvaluationReview.create).not.toHaveBeenCalled();
  });

  it('8. REJECTED sur l’original remplacé : refusé 409', async () => {
    mockTargetEvaluation();
    mockReplacedBy(EVAL_B);
    tx.craapEvaluationReview.findUnique.mockResolvedValue(null);

    await expect(
      service.createReview(
        {
          projectId: PROJECT_ID,
          processedItemId: ITEM_ID,
          craapEvaluationId: EVAL_A,
          action: 'REJECTED',
          comment: 'rejet tardif',
          idempotencyKey: IDEM_KEY,
        },
        USER_ID,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.craapEvaluationReview.create).not.toHaveBeenCalled();
  });

  it('9. CORRECTED sur une évaluation déjà remplacée : refusé sans évaluation orpheline', async () => {
    mockTargetEvaluation();
    mockReplacedBy(EVAL_B);
    tx.craapEvaluationReview.findUnique.mockResolvedValue(null);
    tx.craapEvaluation.findUnique.mockResolvedValue(null);

    await expect(
      service.createReview(
        {
          projectId: PROJECT_ID,
          processedItemId: ITEM_ID,
          craapEvaluationId: EVAL_A,
          action: 'CORRECTED',
          comment: 'seconde correction',
          idempotencyKey: IDEM_KEY,
          correctedEvaluation: validEvaluation(),
        },
        USER_ID,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.craapEvaluation.create).not.toHaveBeenCalled();
    expect(tx.craapEvaluationReview.create).not.toHaveBeenCalled();
  });

  it('10. review sur l’évaluation courante : acceptée', async () => {
    mockTargetEvaluation();
    mockReplacedBy(null);
    tx.craapEvaluationReview.findUnique.mockResolvedValue(null);
    tx.craapEvaluationReview.create.mockResolvedValue({
      id: 'r-new',
      action: 'VALIDATED',
    });

    const res = await service.createReview(
      {
        projectId: PROJECT_ID,
        processedItemId: ITEM_ID,
        craapEvaluationId: EVAL_B,
        action: 'VALIDATED',
        idempotencyKey: IDEM_KEY,
      },
      USER_ID,
    );
    expect(res.created).toBe(true);
    expect(tx.craapEvaluationReview.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          craap_evaluation_id: EVAL_B,
          action: 'CORRECTED',
        }),
      }),
    );
  });

  it('R3 : une correction vers une évaluation non HUMAN_CORRECTION ne remplace pas l’original', async () => {
    tx.craapEvaluation.findFirst.mockImplementation(async (args: any) => {
      if (args?.where?.origin === 'HUMAN_CORRECTION') return null;
      return { id: EVAL_A, project_id: PROJECT_ID, processed_item_id: ITEM_ID };
    });
    mockReplacedBy(EVAL_B);
    tx.craapEvaluationReview.findUnique.mockResolvedValue(null);
    tx.craapEvaluationReview.create.mockResolvedValue({ id: 'r-new' });

    const res = await service.createReview(
      {
        projectId: PROJECT_ID,
        processedItemId: ITEM_ID,
        craapEvaluationId: EVAL_A,
        action: 'VALIDATED',
        idempotencyKey: IDEM_KEY,
      },
      USER_ID,
    );
    expect(res.created).toBe(true);
    expect(tx.craapEvaluationReview.create).toHaveBeenCalledTimes(1);
  });

  it('R4 : correction suivie d’une correction de B vers C, puis review sur B (remplacée) refusée', async () => {
    mockTargetEvaluation();
    mockReplacedBy(EVAL_C);
    tx.craapEvaluationReview.findUnique.mockResolvedValue(null);

    await expect(
      service.createReview(
        {
          projectId: PROJECT_ID,
          processedItemId: ITEM_ID,
          craapEvaluationId: EVAL_B,
          action: 'VALIDATED',
          idempotencyKey: IDEM_KEY,
        },
        USER_ID,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.craapEvaluationReview.create).not.toHaveBeenCalled();
  });

  it('R4 : retry idempotent d’une CORRECTED déjà enregistrée reste accepté', async () => {
    mockTargetEvaluation();
    mockReplacedBy(EVAL_B);
    tx.craapEvaluation.findUnique.mockResolvedValue(
      evaluationRow(EVAL_B, { origin: 'HUMAN_CORRECTION' }),
    );
    tx.craapEvaluationReview.findUnique.mockResolvedValue(
      reviewRow('r-corr', '2026-12-18T11:00:00.000Z', {
        action: 'CORRECTED',
        comment: 'fix',
        craap_evaluation_id: EVAL_A,
        corrected_evaluation_id: EVAL_B,
      }),
    );

    const res = await service.createReview(
      {
        projectId: PROJECT_ID,
        processedItemId: ITEM_ID,
        craapEvaluationId: EVAL_A,
        action: 'CORRECTED',
        comment: 'fix',
        idempotencyKey: IDEM_KEY,
        correctedEvaluation: validEvaluation(),
      },
      USER_ID,
    );
    expect(res.created).toBe(false);
    expect((res.review as any).id).toBe('r-corr');
    expect(tx.craapEvaluationReview.create).not.toHaveBeenCalled();
  });

  // --- R5 : plusieurs reviewers, idempotence, concurrence ---

  it('11. deux reviewers et deux clés différentes : deux entrées conservées dans l’historique', async () => {
    mockTargetEvaluation();
    mockReplacedBy(null);
    tx.craapEvaluationReview.findUnique.mockResolvedValue(null);
    tx.craapEvaluationReview.create
      .mockResolvedValueOnce(reviewRow('r-u1', '2026-12-18T10:00:00.000Z'))
      .mockResolvedValueOnce(reviewRow('r-u2', '2026-12-18T10:05:00.000Z'));

    const first = await service.createReview(
      {
        projectId: PROJECT_ID,
        processedItemId: ITEM_ID,
        craapEvaluationId: EVAL_A,
        action: 'VALIDATED',
        idempotencyKey: 'idem-user-1',
      },
      USER_ID,
    );
    const second = await service.createReview(
      {
        projectId: PROJECT_ID,
        processedItemId: ITEM_ID,
        craapEvaluationId: EVAL_A,
        action: 'VALIDATED',
        idempotencyKey: 'idem-user-2',
      },
      OTHER_USER_ID,
    );
    expect(first.created).toBe(true);
    expect(second.created).toBe(true);
    expect(tx.craapEvaluationReview.create).toHaveBeenCalledTimes(2);
    const rows = tx.craapEvaluationReview.create.mock.calls.map(
      (c: any) => c[0].data.reviewer_user_id,
    );
    expect(rows).toEqual([USER_ID, OTHER_USER_ID]);
    expect(tx.craapEvaluationReview.update).toBeUndefined();
    expect(tx.craapEvaluationReview.delete).toBeUndefined();
  });

  it('12. même clé et même payload : idempotence sans nouvelle entrée', async () => {
    mockTargetEvaluation();
    tx.craapEvaluationReview.findUnique.mockResolvedValue(reviewRow('r1', '2026-12-18T10:00:00.000Z'));

    const res = await service.createReview(
      {
        projectId: PROJECT_ID,
        processedItemId: ITEM_ID,
        craapEvaluationId: EVAL_A,
        action: 'VALIDATED',
        idempotencyKey: IDEM_KEY,
      },
      USER_ID,
    );
    expect(res.created).toBe(false);
    expect((res.review as any).id).toBe('r1');
    expect(tx.craapEvaluationReview.create).not.toHaveBeenCalled();
  });

  it('13. même clé et payload différent : conflit 409', async () => {
    mockTargetEvaluation();
    tx.craapEvaluationReview.findUnique.mockResolvedValue(
      reviewRow('r1', '2026-12-18T10:00:00.000Z', {
        action: 'REJECTED',
        comment: 'motif A',
      }),
    );
    await expect(
      service.createReview(
        {
          projectId: PROJECT_ID,
          processedItemId: ITEM_ID,
          craapEvaluationId: EVAL_A,
          action: 'REJECTED',
          comment: 'motif B',
          idempotencyKey: IDEM_KEY,
        },
        USER_ID,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.craapEvaluationReview.create).not.toHaveBeenCalled();
  });

  it('14. deux corrections concurrentes : la seconde est refusée après verrou, aucune évaluation orpheline', async () => {
    mockTargetEvaluation();
    tx.craapEvaluationReview.findUnique.mockResolvedValue(null);
    // La première correction concurrente a déjà commité : A est remplacée par B.
    mockReplacedBy(EVAL_B);
    tx.craapEvaluation.findUnique.mockResolvedValue(null);

    await expect(
      service.createReview(
        {
          projectId: PROJECT_ID,
          processedItemId: ITEM_ID,
          craapEvaluationId: EVAL_A,
          action: 'CORRECTED',
          comment: 'correction concurrente',
          idempotencyKey: 'idem-other',
          correctedEvaluation: validEvaluation(),
        },
        USER_ID,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(tx.craapEvaluation.create).not.toHaveBeenCalled();
    expect(tx.craapEvaluationReview.create).not.toHaveBeenCalled();
  });

  it('15. deux reviews concurrentes : l’état effectif est déterministe (dernière review)', async () => {
    const reviews = [
      reviewRow('r1', '2026-12-18T10:00:00.000Z', { action: 'VALIDATED' }),
      reviewRow('r2', '2026-12-18T10:00:01.000Z', {
        action: 'REJECTED',
        comment: 'rejet',
        reviewer_user_id: OTHER_USER_ID,
      }),
    ];
    prisma.craapEvaluationReview.findMany.mockResolvedValue(reviews);
    const res = await service.getEffectiveEvaluation(PROJECT_ID, ITEM_ID, USER_ID);
    expect(res.state).toBe('REJECTED');
    expect(res.effectiveEvaluationId).toBeNull();
    expect((res.latestReview as any).id).toBe('r2');

    // Ordre inverse fourni par la base : le tri created_at ASC / id ASC rétablit r2 dernier.
    prisma.craapEvaluationReview.findMany.mockResolvedValue([...reviews].reverse());
    const res2 = await service.getEffectiveEvaluation(PROJECT_ID, ITEM_ID, USER_ID);
    expect(res2.state).toBe('REJECTED');
    expect((res2.latestReview as any).id).toBe('r2');
  });
});
