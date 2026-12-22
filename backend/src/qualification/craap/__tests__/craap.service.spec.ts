import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { CraapService } from '../craap.service';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const ITEM_ID = '22222222-2222-4222-8222-222222222222';
const QUALIF_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_QUALIF_ID = '99999999-9999-4999-8999-999999999999';
const EVAL_ID = '44444444-4444-4444-8444-444444444444';
const USER_ID = '55555555-5555-4555-8555-555555555555';
const OTHER_USER_ID = '66666666-6666-4666-8666-666666666666';
const IDEM_KEY = 'idem-key-0001';

const PUBLISHED_AT = new Date('2026-01-15T00:00:00.000Z');

const SOURCE = {
  id: ITEM_ID,
  title: 'Titre du document',
  content_clean: 'Texte présent dans le document source.',
  content_excerpt: null,
  published_at: PUBLISHED_AT,
  raw_item: { hash: 'raw-hash-1' },
  project: { monitoring_type: 'TECHNOLOGICAL' },
};

const QUALIFICATION_ROW = {
  id: QUALIF_ID,
  project_id: PROJECT_ID,
  processed_item_id: ITEM_ID,
  decision: 'KEEP',
  config_hash: 'qualif-hash-1',
  config_version: 3,
  evaluated_at: new Date('2026-02-01T00:00:00.000Z'),
};

function p2002(): any {
  const e: any = new Error('Unique constraint failed');
  e.code = 'P2002';
  return e;
}

function p2003(): any {
  const e: any = new Error('Foreign key constraint failed');
  e.code = 'P2003';
  return e;
}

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

function evaluationRow(overrides: Record<string, any> = {}): any {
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
    id: input.id ?? EVAL_ID,
    project_id: PROJECT_ID,
    processed_item_id: ITEM_ID,
    qualification_id: input.qualificationId ?? null,
    ...dim('currency'),
    ...dim('relevance'),
    ...dim('authority'),
    ...dim('accuracy'),
    ...dim('purpose'),
    unknowns: input.unknowns ?? [],
    limitations: input.limitations ?? [],
    origin: input.origin ?? 'PROPOSED_RULE',
    input_fingerprint: input.inputFingerprint ?? 'rule:sha256:legacy',
    ruleset_version: input.rulesetVersion,
    prompt_version: input.promptVersion ?? null,
    model_used: input.modelUsed ?? null,
    llm_raw_response: input.llmRawResponse ?? null,
    config_snapshot: null,
    config_snapshot_v2: null,
    created_by_user_id: USER_ID,
  };
}

function reviewRow(overrides: Record<string, any> = {}) {
  return {
    id: 'rel-review-0001',
    project_id: PROJECT_ID,
    processed_item_id: ITEM_ID,
    craap_evaluation_id: EVAL_ID,
    action: 'VALIDATED',
    reviewer_user_id: USER_ID,
    comment: null,
    idempotency_key: IDEM_KEY,
    corrected_evaluation_id: null,
    created_at: new Date('2026-03-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('CraapService (P2.1 + C1/C2/C3/D19)', () => {
  let prisma: any;
  let tx: any;
  let orgAccess: any;
  let service: CraapService;

  beforeEach(() => {
    tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      processedItem: { findFirst: jest.fn().mockResolvedValue(SOURCE) },
      documentQualification: {
        findFirst: jest.fn().mockResolvedValue(QUALIFICATION_ROW),
        findUnique: jest.fn().mockResolvedValue(QUALIFICATION_ROW),
      },
      craapEvaluation: { findUnique: jest.fn(), create: jest.fn(), findFirst: jest.fn(), findMany: jest.fn() },
      craapEvaluationReview: { findUnique: jest.fn(), create: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    };
    prisma = {
      $transaction: jest.fn(async (cb: any) => cb(tx)),
      craapEvaluation: { findFirst: jest.fn(), findMany: jest.fn(), findUnique: jest.fn() },
      craapEvaluationReview: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn() },
      processedItem: { findFirst: jest.fn().mockResolvedValue(SOURCE) },
    };
    orgAccess = {
      assertProjectRead: jest.fn().mockResolvedValue({ project: { owner_user_id: 'owner' }, orgRole: 'PROPRIETAIRE', canWrite: true }),
      assertProjectWrite: jest.fn().mockResolvedValue({ project: { owner_user_id: 'owner' }, orgRole: 'PROPRIETAIRE', canWrite: true }),
    };
    service = new CraapService(prisma, orgAccess);
  });

  // --- A1 / A2 : RBAC et identité ---

  it('createEvaluation exige un acteur authentifié valide', async () => {
    await expect(service.createEvaluation(validEvaluation(), '')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(service.createEvaluation(validEvaluation(), 'not-a-uuid')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(orgAccess.assertProjectWrite).not.toHaveBeenCalled();
  });

  it('createEvaluation applique le RBAC écriture avant toute transaction', async () => {
    orgAccess.assertProjectWrite.mockRejectedValue(new ForbiddenException('lecture seule'));
    await expect(service.createEvaluation(validEvaluation(), USER_ID)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(orgAccess.assertProjectWrite).toHaveBeenCalledWith(PROJECT_ID, USER_ID);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('les méthodes de lecture appliquent le RBAC lecture avant tout accès DB', async () => {
    orgAccess.assertProjectRead.mockRejectedValue(new ForbiddenException('refus'));
    await expect(service.getEvaluation(PROJECT_ID, EVAL_ID, USER_ID)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.listEvaluations(PROJECT_ID, ITEM_ID, USER_ID)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.getLatestEvaluation(PROJECT_ID, ITEM_ID, USER_ID)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.listReviews(PROJECT_ID, EVAL_ID, USER_ID)).rejects.toBeInstanceOf(ForbiddenException);
    expect(orgAccess.assertProjectRead).toHaveBeenCalledWith(PROJECT_ID, USER_ID);
    expect(prisma.craapEvaluation.findFirst).not.toHaveBeenCalled();
    expect(prisma.craapEvaluation.findMany).not.toHaveBeenCalled();
    expect(prisma.craapEvaluationReview.findMany).not.toHaveBeenCalled();
  });

  it('createReview exige PROPRIETAIRE/MANAGER (EQUIPE_VEILLE refusée)', async () => {
    orgAccess.assertProjectWrite.mockResolvedValue({
      project: { owner_user_id: 'owner' },
      orgRole: 'EQUIPE_VEILLE',
      canWrite: true,
    });
    await expect(
      service.createReview(
        {
          projectId: PROJECT_ID, processedItemId: ITEM_ID, craapEvaluationId: EVAL_ID,
          action: 'VALIDATED', idempotencyKey: IDEM_KEY,
        },
        USER_ID,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuse createdByUserId / reviewerUserId fournis par le payload (usurpation)', async () => {
    await expect(
      service.createEvaluation(validEvaluation({ createdByUserId: OTHER_USER_ID }), USER_ID),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.createReview(
        {
          projectId: PROJECT_ID, processedItemId: ITEM_ID, craapEvaluationId: EVAL_ID,
          reviewerUserId: OTHER_USER_ID, action: 'VALIDATED', idempotencyKey: IDEM_KEY,
        },
        USER_ID,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  // --- N15 / C3 : origine et empreinte serveur ---

  it('N15 : refuse une origine fournie par le client', async () => {
    await expect(
      service.createEvaluation(validEvaluation({ origin: 'PROPOSED_LLM' }), USER_ID),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('C3 : refuse inputFingerprint et configSnapshot fournis par le client', async () => {
    await expect(
      service.createEvaluation(validEvaluation({ inputFingerprint: 'client-fp' }), USER_ID),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.createEvaluation(validEvaluation({ configSnapshot: { fake: true } }), USER_ID),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  // --- Création évaluation ---

  it('crée une évaluation (append-only) avec l’identité authentifiée et l’empreinte serveur', async () => {
    tx.craapEvaluation.findUnique.mockResolvedValue(null);
    tx.craapEvaluation.create.mockImplementation(async (args: any) => ({ id: 'e1', ...args.data }));

    const res = await service.createEvaluation(validEvaluation(), USER_ID);
    expect(res.created).toBe(true);
    expect(tx.craapEvaluation.create).toHaveBeenCalledTimes(1);
    const data = tx.craapEvaluation.create.mock.calls[0][0].data;
    expect(data.project_id).toBe(PROJECT_ID);
    expect(data.processed_item_id).toBe(ITEM_ID);
    // C3 : empreinte calculée par le serveur, au format namespace:sha256:hex.
    expect(data.input_fingerprint).toMatch(/^rule:sha256:[0-9a-f]{64}$/);
    expect(data.origin).toBe('PROPOSED_RULE');
    expect(data.currency_score).toBeNull();
    expect(data.relevance_score).toBe(2);
    expect(data.created_by_user_id).toBe(USER_ID);
    // D19(b) : snapshot serveur versionné, colonne additive ; legacy intacte.
    expect(data.config_snapshot_v2).toMatchObject({
      snapshot_version: 1,
      monitoring_type: 'TECHNOLOGICAL',
      currency_profile: { name: 'TECHNOLOGICAL' },
      qualification: { id: QUALIF_ID, decision: 'KEEP' },
      origin: 'PROPOSED_RULE',
      operation_id: null,
      input_fingerprint: data.input_fingerprint,
    });
    expect(data.config_snapshot).toBeUndefined();
    // ancrages enrichis par vérification réelle
    expect(data.relevance_anchors[0]).toMatchObject({ verified: true, verificationStatus: 'VERIFIED' });
    expect(tx.craapEvaluation.update).toBeUndefined();
    expect(tx.craapEvaluation.delete).toBeUndefined();
  });

  it('C1 : prend le verrou advisory en première instruction de la transaction', async () => {
    tx.craapEvaluation.findUnique.mockResolvedValue(null);
    tx.craapEvaluation.create.mockImplementation(async (args: any) => ({ id: 'e1', ...args.data }));
    await service.createEvaluation(validEvaluation(), USER_ID);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('C1 : refuse une qualification remplacée => 409', async () => {
    tx.documentQualification.findFirst.mockResolvedValue({
      ...QUALIFICATION_ROW,
      id: OTHER_QUALIF_ID,
    });
    tx.craapEvaluation.findUnique.mockResolvedValue(null);
    await expect(service.createEvaluation(validEvaluation(), USER_ID)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(tx.craapEvaluation.create).not.toHaveBeenCalled();
  });

  it('refuse si document hors projet', async () => {
    tx.processedItem.findFirst.mockResolvedValue(null);
    await expect(service.createEvaluation(validEvaluation(), USER_ID)).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.craapEvaluation.create).not.toHaveBeenCalled();
  });

  it('refuse qualification_id incohérente (autre projet/document)', async () => {
    tx.documentQualification.findUnique.mockResolvedValue(null);
    await expect(
      service.createEvaluation(validEvaluation({ qualificationId: QUALIF_ID }), USER_ID),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  // --- A5 : ancrages ---

  it('vérifie les ancrages : citation introuvable => rejet', async () => {
    await expect(
      service.createEvaluation(
        validEvaluation({
          purpose: validDimension({ anchors: [{ field: 'content_clean', quote: 'citation inventée' }] }),
        }),
        USER_ID,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.craapEvaluation.create).not.toHaveBeenCalled();
  });

  it('ancrage sur source absente => SOURCE_UNAVAILABLE (jamais vérifié)', async () => {
    tx.craapEvaluation.findUnique.mockResolvedValue(null);
    tx.craapEvaluation.create.mockImplementation(async (args: any) => ({ id: 'e1', ...args.data }));

    await service.createEvaluation(
      validEvaluation({
        purpose: validDimension({ anchors: [{ field: 'content_excerpt', quote: 'extrait' }] }),
      }),
      USER_ID,
    );
    const data = tx.craapEvaluation.create.mock.calls[0][0].data;
    expect(data.purpose_anchors[0]).toMatchObject({
      verified: false,
      verificationStatus: 'SOURCE_UNAVAILABLE',
    });
  });

  it('ancrage sans citation => NO_QUOTE', async () => {
    tx.craapEvaluation.findUnique.mockResolvedValue(null);
    tx.craapEvaluation.create.mockImplementation(async (args: any) => ({ id: 'e1', ...args.data }));
    await service.createEvaluation(
      validEvaluation({ purpose: validDimension({ anchors: [{ field: 'title', note: 'métadonnée' }] }) }),
      USER_ID,
    );
    const data = tx.craapEvaluation.create.mock.calls[0][0].data;
    expect(data.purpose_anchors[0]).toMatchObject({ verified: false, verificationStatus: 'NO_QUOTE' });
  });

  // --- A3 / A6 : idempotence et P2002 ---

  it('idempotence: même empreinte + même payload => retourne existant sans revérifier les ancrages', async () => {
    tx.craapEvaluation.findUnique.mockResolvedValue(evaluationRow());
    // Source modifiée : un rejeu ne doit pas échouer sur les ancrages (D15).
    tx.processedItem.findFirst.mockResolvedValue({ ...SOURCE, content_clean: 'Contenu retraité.' });

    const res = await service.createEvaluation(validEvaluation(), USER_ID);
    expect(res.created).toBe(false);
    expect((res.evaluation as any).id).toBe(EVAL_ID);
    expect(tx.craapEvaluation.create).not.toHaveBeenCalled();
  });

  it('idempotence: même empreinte + payload différent => conflit 409', async () => {
    tx.craapEvaluation.findUnique.mockResolvedValue(
      evaluationRow({ purpose: validDimension({ score: 0 }) }),
    );
    await expect(service.createEvaluation(validEvaluation(), USER_ID)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(tx.craapEvaluation.create).not.toHaveBeenCalled();
  });

  it('conflit concurrent P2002 évaluation: relit et compare le payload', async () => {
    tx.craapEvaluation.findUnique.mockResolvedValue(null);
    tx.craapEvaluation.create.mockRejectedValue(p2002());
    prisma.craapEvaluation.findUnique.mockResolvedValue(evaluationRow());

    const res = await service.createEvaluation(validEvaluation(), USER_ID);
    expect(res.created).toBe(false);
    expect((res.evaluation as any).id).toBe(EVAL_ID);
  });

  it('conflit concurrent P2002 évaluation: payload différent => 409', async () => {
    tx.craapEvaluation.findUnique.mockResolvedValue(null);
    tx.craapEvaluation.create.mockRejectedValue(p2002());
    prisma.craapEvaluation.findUnique.mockResolvedValue(
      evaluationRow({ purpose: validDimension({ score: 0 }) }),
    );
    await expect(service.createEvaluation(validEvaluation(), USER_ID)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('P2002 évaluation sans existant relisible => ConflictException (pas d’erreur Prisma brute)', async () => {
    tx.craapEvaluation.findUnique.mockResolvedValue(null);
    tx.craapEvaluation.create.mockRejectedValue(p2002());
    prisma.craapEvaluation.findUnique.mockResolvedValue(null);
    await expect(service.createEvaluation(validEvaluation(), USER_ID)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('P2003 => BadRequest explicite', async () => {
    tx.craapEvaluation.findUnique.mockResolvedValue(null);
    tx.craapEvaluation.create.mockRejectedValue(p2003());
    await expect(service.createEvaluation(validEvaluation(), USER_ID)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  // --- Reviews ---

  it('review VALIDATED idempotente avec identité authentifiée', async () => {
    tx.craapEvaluation.findFirst.mockResolvedValue({ id: EVAL_ID, project_id: PROJECT_ID, processed_item_id: ITEM_ID });
    tx.craapEvaluationReview.findUnique.mockResolvedValue(null);
    tx.craapEvaluationReview.create.mockResolvedValue({ id: 'r1', action: 'VALIDATED' });

    const res = await service.createReview(
      {
        projectId: PROJECT_ID, processedItemId: ITEM_ID, craapEvaluationId: EVAL_ID,
        action: 'VALIDATED', idempotencyKey: IDEM_KEY,
      },
      USER_ID,
    );
    expect(res.created).toBe(true);
    expect(tx.craapEvaluationReview.create.mock.calls[0][0].data.reviewer_user_id).toBe(USER_ID);
    expect(tx.craapEvaluationReview.create.mock.calls[0][0].data.corrected_evaluation_id).toBeNull();
  });

  it('review REJECTED sans commentaire => refus', async () => {
    await expect(
      service.createReview(
        {
          projectId: PROJECT_ID, processedItemId: ITEM_ID, craapEvaluationId: EVAL_ID,
          action: 'REJECTED', idempotencyKey: IDEM_KEY,
        },
        USER_ID,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('review idempotente: même clé + même contenu => existant', async () => {
    tx.craapEvaluation.findFirst.mockResolvedValue({ id: EVAL_ID, project_id: PROJECT_ID, processed_item_id: ITEM_ID });
    tx.craapEvaluationReview.findUnique.mockResolvedValue(reviewRow({ comment: null }));

    const res = await service.createReview(
      {
        projectId: PROJECT_ID, processedItemId: ITEM_ID, craapEvaluationId: EVAL_ID,
        action: 'VALIDATED', idempotencyKey: IDEM_KEY,
      },
      USER_ID,
    );
    expect(res.created).toBe(false);
    expect((res.review as any).id).toBe('rel-review-0001');
    expect(tx.craapEvaluationReview.create).not.toHaveBeenCalled();
  });

  it('review idempotente: même clé + commentaire différent => conflit 409', async () => {
    tx.craapEvaluation.findFirst.mockResolvedValue({ id: EVAL_ID, project_id: PROJECT_ID, processed_item_id: ITEM_ID });
    tx.craapEvaluationReview.findUnique.mockResolvedValue(reviewRow({ action: 'REJECTED', comment: 'motif A' }));

    await expect(
      service.createReview(
        {
          projectId: PROJECT_ID, processedItemId: ITEM_ID, craapEvaluationId: EVAL_ID,
          action: 'REJECTED', comment: 'motif B', idempotencyKey: IDEM_KEY,
        },
        USER_ID,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('review P2002 concurrent: relit la review hors transaction et la retourne', async () => {
    tx.craapEvaluation.findFirst.mockResolvedValue({ id: EVAL_ID, project_id: PROJECT_ID, processed_item_id: ITEM_ID });
    tx.craapEvaluationReview.findUnique.mockResolvedValue(null);
    tx.craapEvaluationReview.create.mockRejectedValue(p2002());
    prisma.craapEvaluationReview.findUnique.mockResolvedValue(reviewRow());

    const res = await service.createReview(
      {
        projectId: PROJECT_ID, processedItemId: ITEM_ID, craapEvaluationId: EVAL_ID,
        action: 'VALIDATED', idempotencyKey: IDEM_KEY,
      },
      USER_ID,
    );
    expect(res.created).toBe(false);
    expect((res.review as any).id).toBe('rel-review-0001');
  });

  it('review P2002 sans existant relisible => ConflictException', async () => {
    tx.craapEvaluation.findFirst.mockResolvedValue({ id: EVAL_ID, project_id: PROJECT_ID, processed_item_id: ITEM_ID });
    tx.craapEvaluationReview.findUnique.mockResolvedValue(null);
    tx.craapEvaluationReview.create.mockRejectedValue(p2002());
    prisma.craapEvaluationReview.findUnique.mockResolvedValue(null);
    await expect(
      service.createReview(
        {
          projectId: PROJECT_ID, processedItemId: ITEM_ID, craapEvaluationId: EVAL_ID,
          action: 'VALIDATED', idempotencyKey: IDEM_KEY,
        },
        USER_ID,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  // --- A4 : CORRECTED atomique ---

  function mockCorrectedCreation(correctedRow: any = null) {
    tx.craapEvaluation.findFirst.mockResolvedValue({ id: EVAL_ID, project_id: PROJECT_ID, processed_item_id: ITEM_ID });
    tx.craapEvaluationReview.findUnique.mockResolvedValue(null);
    tx.craapEvaluation.findUnique.mockResolvedValue(correctedRow);
    tx.craapEvaluation.create.mockResolvedValue({ id: 'e-corr', input_fingerprint: 'human:sha256:mock' });
    tx.craapEvaluationReview.create.mockResolvedValue({ id: 'r3', action: 'CORRECTED', corrected_evaluation_id: 'e-corr' });
  }

  it('CORRECTED crée évaluation corrigée + review dans la même transaction', async () => {
    mockCorrectedCreation(null);

    const res = await service.createReview(
      {
        projectId: PROJECT_ID, processedItemId: ITEM_ID, craapEvaluationId: EVAL_ID,
        action: 'CORRECTED', comment: 'fix', idempotencyKey: IDEM_KEY,
        correctedEvaluation: validEvaluation(),
      },
      USER_ID,
    );

    expect(res.created).toBe(true);
    expect(tx.craapEvaluation.create).toHaveBeenCalledTimes(1);
    const data = tx.craapEvaluation.create.mock.calls[0][0].data;
    expect(data.origin).toBe('HUMAN_CORRECTION');
    expect(data.created_by_user_id).toBe(USER_ID);
    // D19(a) : l'identité de l'opération est l'évaluation corrigée.
    expect(data.input_fingerprint).toMatch(/^human:sha256:[0-9a-f]{64}$/);
    expect(data.config_snapshot_v2.operation_id).toBe(EVAL_ID);
    expect(tx.craapEvaluationReview.create.mock.calls[0][0].data.reviewer_user_id).toBe(USER_ID);
    expect(tx.craapEvaluationReview.create.mock.calls[0][0].data.corrected_evaluation_id).toBe('e-corr');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('CORRECTED concurrent (P2002 review) : retourne la review concurrente identique', async () => {
    mockCorrectedCreation(null);
    tx.craapEvaluationReview.create.mockRejectedValue(p2002());
    prisma.craapEvaluationReview.findUnique.mockResolvedValue(
      reviewRow({ action: 'CORRECTED', comment: 'fix', corrected_evaluation_id: 'e-corr' }),
    );
    prisma.craapEvaluation.findUnique.mockResolvedValue(
      evaluationRow({ origin: 'HUMAN_CORRECTION' }),
    );

    const res = await service.createReview(
      {
        projectId: PROJECT_ID, processedItemId: ITEM_ID, craapEvaluationId: EVAL_ID,
        action: 'CORRECTED', comment: 'fix', idempotencyKey: IDEM_KEY,
        correctedEvaluation: validEvaluation(),
      },
      USER_ID,
    );

    expect(res.created).toBe(false);
    expect((res.review as any).corrected_evaluation_id).toBe('e-corr');
    expect(prisma.craapEvaluationReview.findUnique).toHaveBeenCalledTimes(1);
  });

  it('CORRECTED concurrent (P2002 review) avec payload différent => conflit 409', async () => {
    mockCorrectedCreation(null);
    tx.craapEvaluationReview.create.mockRejectedValue(p2002());
    prisma.craapEvaluationReview.findUnique.mockResolvedValue(
      reviewRow({ action: 'CORRECTED', comment: 'autre fix', corrected_evaluation_id: 'e-corr' }),
    );

    await expect(
      service.createReview(
        {
          projectId: PROJECT_ID, processedItemId: ITEM_ID, craapEvaluationId: EVAL_ID,
          action: 'CORRECTED', comment: 'fix', idempotencyKey: IDEM_KEY,
          correctedEvaluation: validEvaluation(),
        },
        USER_ID,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('CORRECTED réutilise une évaluation corrigée existante au même payload', async () => {
    mockCorrectedCreation({
      ...evaluationRow({ origin: 'HUMAN_CORRECTION' }),
      id: 'e-corr',
    });

    const res = await service.createReview(
      {
        projectId: PROJECT_ID, processedItemId: ITEM_ID, craapEvaluationId: EVAL_ID,
        action: 'CORRECTED', comment: 'fix', idempotencyKey: IDEM_KEY,
        correctedEvaluation: validEvaluation(),
      },
      USER_ID,
    );
    expect(res.created).toBe(true);
    expect(tx.craapEvaluation.create).not.toHaveBeenCalled();
    expect(tx.craapEvaluationReview.create.mock.calls[0][0].data.corrected_evaluation_id).toBe('e-corr');
  });

  it('CORRECTED refuse une évaluation corrigée existante au payload différent', async () => {
    mockCorrectedCreation(
      evaluationRow({ origin: 'HUMAN_CORRECTION', purpose: validDimension({ score: 0 }) }),
    );

    await expect(
      service.createReview(
        {
          projectId: PROJECT_ID, processedItemId: ITEM_ID, craapEvaluationId: EVAL_ID,
          action: 'CORRECTED', comment: 'fix', idempotencyKey: IDEM_KEY,
          correctedEvaluation: validEvaluation(),
        },
        USER_ID,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('CORRECTED : qualification remplacée => 409, aucune écriture', async () => {
    tx.craapEvaluation.findFirst.mockResolvedValue({ id: EVAL_ID, project_id: PROJECT_ID, processed_item_id: ITEM_ID });
    tx.craapEvaluationReview.findUnique.mockResolvedValue(null);
    tx.documentQualification.findFirst.mockResolvedValue({ ...QUALIFICATION_ROW, id: OTHER_QUALIF_ID });

    await expect(
      service.createReview(
        {
          projectId: PROJECT_ID, processedItemId: ITEM_ID, craapEvaluationId: EVAL_ID,
          action: 'CORRECTED', comment: 'fix', idempotencyKey: IDEM_KEY,
          correctedEvaluation: validEvaluation(),
        },
        USER_ID,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.craapEvaluation.create).not.toHaveBeenCalled();
    expect(tx.craapEvaluationReview.create).not.toHaveBeenCalled();
  });

  it('refuse review si évaluation hors projet/document', async () => {
    tx.processedItem.findFirst.mockResolvedValue(SOURCE);
    tx.craapEvaluation.findFirst.mockResolvedValue(null);
    await expect(
      service.createReview(
        {
          projectId: PROJECT_ID, processedItemId: ITEM_ID, craapEvaluationId: EVAL_ID,
          action: 'VALIDATED', idempotencyKey: IDEM_KEY,
        },
        USER_ID,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  // --- RBAC helpers ---

  it('RBAC: EQUIPE_VEILLE peut proposer (write) mais pas valider/rejeter/corriger', async () => {
    orgAccess.assertProjectWrite.mockResolvedValue({
      project: { owner_user_id: 'owner' },
      orgRole: 'EQUIPE_VEILLE',
      canWrite: true,
    });
    await expect(service.assertProjectWriteAccess(PROJECT_ID, USER_ID)).resolves.toBeUndefined();
    await expect(service.assertReviewPermission(PROJECT_ID, USER_ID)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('RBAC: LECTEUR ne peut ni proposer ni reviewer', async () => {
    orgAccess.assertProjectWrite.mockRejectedValue(new ForbiddenException('no'));
    await expect(service.assertProjectWriteAccess(PROJECT_ID, USER_ID)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.assertReviewPermission(PROJECT_ID, USER_ID)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('RBAC: MANAGER peut valider/rejeter/corriger', async () => {
    orgAccess.assertProjectWrite.mockResolvedValue({
      project: { owner_user_id: 'owner' },
      orgRole: 'MANAGER',
      canWrite: true,
    });
    await expect(service.assertReviewPermission(PROJECT_ID, USER_ID)).resolves.toBeUndefined();
  });

  it('immutabilité: le service n’expose jamais update/delete sur CRAAP', () => {
    expect((service as any).updateEvaluation).toBeUndefined();
    expect((service as any).deleteEvaluation).toBeUndefined();
    expect((service as any).updateReview).toBeUndefined();
    expect((service as any).deleteReview).toBeUndefined();
  });

  // --- Premier consommateur CRAAP : lecture des évaluations d'un document ---

  it('consommateur: document sans évaluation => tableau vide, aucune invention', async () => {
    prisma.craapEvaluation.findMany.mockResolvedValue([]);
    const res = await service.listEvaluations(PROJECT_ID, ITEM_ID, USER_ID);
    expect(res).toEqual([]);
    expect(orgAccess.assertProjectRead).toHaveBeenCalledWith(PROJECT_ID, USER_ID);
    expect(prisma.processedItem.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: ITEM_ID, project_id: PROJECT_ID } }),
    );
    expect(prisma.craapEvaluation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { project_id: PROJECT_ID, processed_item_id: ITEM_ID },
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      }),
    );
  });

  it('consommateur: plusieurs évaluations historiques conservées, la plus récente en tête', async () => {
    const recent = evaluationRow({ id: 'eval-recent', createdAt: new Date('2026-03-02T00:00:00.000Z') });
    const older = evaluationRow({ id: 'eval-older', createdAt: new Date('2026-03-01T00:00:00.000Z') });
    prisma.craapEvaluation.findMany.mockResolvedValue([recent, older]);
    const res: any[] = await service.listEvaluations(PROJECT_ID, ITEM_ID, USER_ID);
    expect(res).toHaveLength(2);
    expect(res[0].id).toBe('eval-recent');
    expect(res[1].id).toBe('eval-older');
    expect(prisma.craapEvaluation.findMany).toHaveBeenCalledTimes(1);
    expect(tx.craapEvaluation.create).not.toHaveBeenCalled();
  });

  it('consommateur: document d’un autre projet => 404, aucune évaluation lue', async () => {
    prisma.processedItem.findFirst.mockResolvedValue(null);
    await expect(
      service.listEvaluations(PROJECT_ID, ITEM_ID, USER_ID),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.craapEvaluation.findMany).not.toHaveBeenCalled();
  });
});
