import { BadRequestException } from '@nestjs/common';
import {
  normalizeCraapEvaluationInput,
  normalizeCraapReviewInput,
} from '../craap-validation';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const ITEM_ID = '22222222-2222-4222-8222-222222222222';
const QUALIFICATION_ID = '33333333-3333-4333-8333-333333333333';
const EVAL_ID = '44444444-4444-4444-8444-444444444444';
const IDEM_KEY = 'idem-key-0001';

const PROPOSED_RULE = { origin: 'PROPOSED_RULE' } as const;
const HUMAN_CORRECTION = { origin: 'HUMAN_CORRECTION' } as const;

function validDimension(overrides: Record<string, unknown> = {}) {
  return {
    status: 'KNOWN',
    score: 1,
    rationale: 'Raison valide.',
    origin: 'RULE',
    anchors: [{ field: 'title', quote: 'x' }],
    ...overrides,
  };
}

function validEvaluation(overrides: Record<string, unknown> = {}) {
  return {
    projectId: PROJECT_ID,
    processedItemId: ITEM_ID,
    qualificationId: QUALIFICATION_ID,
    currency: validDimension({ status: 'UNKNOWN', score: null, anchors: [] }),
    relevance: validDimension({ status: 'KNOWN', score: 2 }),
    authority: validDimension({ status: 'NOT_APPLICABLE', score: null }),
    accuracy: validDimension({ status: 'KNOWN', score: 0 }),
    purpose: validDimension({ status: 'KNOWN', score: 1 }),
    unknowns: ['u1'],
    limitations: ['l1'],
    rulesetVersion: 'craap-rules-v1',
    ...overrides,
  };
}

function validReview(overrides: Record<string, unknown> = {}) {
  return {
    projectId: PROJECT_ID,
    processedItemId: ITEM_ID,
    craapEvaluationId: EVAL_ID,
    action: 'VALIDATED',
    idempotencyKey: IDEM_KEY,
    ...overrides,
  };
}

describe('CRAAP validation (P2.1 + C3/C4/N15/N17)', () => {
  it('normalise une évaluation valide', () => {
    const out = normalizeCraapEvaluationInput(
      validEvaluation({ unknowns: ['a', 'a', ' '] }),
      PROPOSED_RULE,
    );
    expect(out.projectId).toBe(PROJECT_ID);
    expect(out.currency.score).toBeNull();
    expect(out.unknowns).toEqual(['a']);
    expect(out.origin).toBe('PROPOSED_RULE');
  });

  it('impose l’origine fournie par le serveur', () => {
    const out = normalizeCraapEvaluationInput(validEvaluation(), HUMAN_CORRECTION);
    expect(out.origin).toBe('HUMAN_CORRECTION');
  });

  it('refuse origin, inputFingerprint et configSnapshot fournis par le client', () => {
    for (const forbidden of [
      { origin: 'PROPOSED_RULE' },
      { inputFingerprint: 'rule:sha256:' + 'a'.repeat(64) },
      { configSnapshot: { fake: true } },
    ]) {
      expect(() =>
        normalizeCraapEvaluationInput(validEvaluation(forbidden), PROPOSED_RULE),
      ).toThrow(BadRequestException);
    }
  });

  it('refuse score/status incohérents', () => {
    expect(() =>
      normalizeCraapEvaluationInput(
        validEvaluation({ currency: validDimension({ status: 'UNKNOWN', score: 0 }) }),
        PROPOSED_RULE,
      ),
    ).toThrow(BadRequestException);

    expect(() =>
      normalizeCraapEvaluationInput(
        validEvaluation({ relevance: validDimension({ status: 'KNOWN', score: null }) }),
        PROPOSED_RULE,
      ),
    ).toThrow(BadRequestException);
  });

  it('C4 : relevance KNOWN exige une qualification', () => {
    expect(() =>
      normalizeCraapEvaluationInput(
        validEvaluation({ qualificationId: null }),
        PROPOSED_RULE,
      ),
    ).toThrow(BadRequestException);

    const out = normalizeCraapEvaluationInput(
      validEvaluation({
        qualificationId: QUALIFICATION_ID,
        relevance: validDimension({ status: 'KNOWN', score: 2 }),
      }),
      PROPOSED_RULE,
    );
    expect(out.qualificationId).toBe(QUALIFICATION_ID);

    // UNKNOWN sans qualification reste accepté.
    const unknown = normalizeCraapEvaluationInput(
      validEvaluation({
        qualificationId: null,
        relevance: validDimension({ status: 'UNKNOWN', score: null }),
      }),
      PROPOSED_RULE,
    );
    expect(unknown.qualificationId).toBeNull();
  });

  it('refuse les champs inconnus', () => {
    expect(() =>
      normalizeCraapEvaluationInput(
        { ...validEvaluation(), global_score: 42 },
        PROPOSED_RULE,
      ),
    ).toThrow(BadRequestException);
  });

  it('refuse un anchor mal formé/champ non autorisé', () => {
    expect(() =>
      normalizeCraapEvaluationInput(
        validEvaluation({
          purpose: validDimension({ anchors: [{ field: 'title', quote: 'x', hack: true }] }),
        }),
        PROPOSED_RULE,
      ),
    ).toThrow(BadRequestException);
  });

  it('refuse un anchor hors liste blanche (field non autorisé)', () => {
    expect(() =>
      normalizeCraapEvaluationInput(
        validEvaluation({
          purpose: validDimension({ anchors: [{ field: 'author_email', quote: 'x' }] }),
        }),
        PROPOSED_RULE,
      ),
    ).toThrow(BadRequestException);
  });

  it('refuse un ancrage qui tente de fournir verified/verificationStatus', () => {
    expect(() =>
      normalizeCraapEvaluationInput(
        validEvaluation({
          purpose: validDimension({
            anchors: [{ field: 'title', quote: 'x', verified: true }],
          }),
        }),
        PROPOSED_RULE,
      ),
    ).toThrow(BadRequestException);
  });

  it('refuse des identifiants non UUID', () => {
    expect(() =>
      normalizeCraapEvaluationInput(validEvaluation({ projectId: 'p1' }), PROPOSED_RULE),
    ).toThrow(BadRequestException);
    expect(() =>
      normalizeCraapEvaluationInput(validEvaluation({ processedItemId: 'd1' }), PROPOSED_RULE),
    ).toThrow(BadRequestException);
    expect(() =>
      normalizeCraapEvaluationInput(
        validEvaluation({ qualificationId: 'q-other' }),
        PROPOSED_RULE,
      ),
    ).toThrow(BadRequestException);
  });

  it('refuse createdByUserId dans le payload d’évaluation', () => {
    expect(() =>
      normalizeCraapEvaluationInput(validEvaluation({ createdByUserId: EVAL_ID }), PROPOSED_RULE),
    ).toThrow(BadRequestException);
  });

  it('refuse reviewerUserId dans le payload de review', () => {
    expect(() =>
      normalizeCraapReviewInput(validReview({ reviewerUserId: EVAL_ID })),
    ).toThrow(BadRequestException);
  });

  it('valide le format de la clé d’idempotence', () => {
    expect(() => normalizeCraapReviewInput(validReview({ idempotencyKey: 'k1' }))).toThrow(
      BadRequestException,
    );
    expect(() =>
      normalizeCraapReviewInput(validReview({ idempotencyKey: 'clé avec espaces' })),
    ).toThrow(BadRequestException);
    expect(
      normalizeCraapReviewInput(validReview({ idempotencyKey: '123e4567-e89b-42d3-a456-426614174000' })).idempotencyKey,
    ).toBe('123e4567-e89b-42d3-a456-426614174000');
  });

  it('borne les objets JSON (profondeur, taille, types)', () => {
    let deep: any = 'ok';
    for (let i = 0; i < 10; i += 1) deep = { next: deep };
    expect(() =>
      normalizeCraapEvaluationInput(
        validEvaluation({ llmRawResponse: deep }),
        PROPOSED_RULE,
      ),
    ).toThrow(BadRequestException);

    expect(() =>
      normalizeCraapEvaluationInput(
        validEvaluation({ llmRawResponse: { blob: 'a'.repeat(40 * 1024) } }),
        PROPOSED_RULE,
      ),
    ).toThrow(BadRequestException);

    expect(() =>
      normalizeCraapEvaluationInput(
        validEvaluation({ llmRawResponse: { n: BigInt(1) } }),
        PROPOSED_RULE,
      ),
    ).toThrow(BadRequestException);

    const ok = normalizeCraapEvaluationInput(
      validEvaluation({ llmRawResponse: { a: 1, nested: { ok: true } } }),
      PROPOSED_RULE,
    );
    expect(ok.llmRawResponse).toEqual({ a: 1, nested: { ok: true } });
  });

  it('refuse une correction sans correctedEvaluation', () => {
    expect(() =>
      normalizeCraapReviewInput(validReview({ action: 'CORRECTED' })),
    ).toThrow(BadRequestException);
  });

  it('refuse correctedEvaluation sur VALIDATED/REJECTED', () => {
    expect(() =>
      normalizeCraapReviewInput(
        validReview({ action: 'VALIDATED', correctedEvaluation: validEvaluation() }),
      ),
    ).toThrow(BadRequestException);
  });

  it('exige un commentaire pour REJECTED', () => {
    expect(() =>
      normalizeCraapReviewInput(validReview({ action: 'REJECTED' })),
    ).toThrow(BadRequestException);
  });

  it('impose HUMAN_CORRECTION et refuse une origine cliente dans la correction', () => {
    expect(() =>
      normalizeCraapReviewInput(
        validReview({
          action: 'CORRECTED',
          comment: 'corr',
          correctedEvaluation: validEvaluation({ origin: 'PROPOSED_RULE' }),
        }),
      ),
    ).toThrow(BadRequestException);
  });

  it('normalise CORRECTED en HUMAN_CORRECTION', () => {
    const out = normalizeCraapReviewInput(
      validReview({
        action: 'CORRECTED',
        comment: 'corr',
        correctedEvaluation: validEvaluation(),
      }),
    );
    expect(out.action).toBe('CORRECTED');
    expect(out.correctedEvaluation?.origin).toBe('HUMAN_CORRECTION');
    expect(out.correctedEvaluation?.qualificationId).toBe(QUALIFICATION_ID);
  });

  it('applique C4 aux corrections humaines', () => {
    expect(() =>
      normalizeCraapReviewInput(
        validReview({
          action: 'CORRECTED',
          comment: 'corr',
          correctedEvaluation: validEvaluation({ qualificationId: null }),
        }),
      ),
    ).toThrow(BadRequestException);
  });
});
