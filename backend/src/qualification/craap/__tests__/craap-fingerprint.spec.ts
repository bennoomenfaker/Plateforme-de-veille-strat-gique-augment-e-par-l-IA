import {
  CraapFingerprintInput,
  computeCraapInputFingerprint,
  currencyThresholdsHash,
  CRAAP_FINGERPRINT_NAMESPACES,
  deriveCurrencyTemporalKey,
} from '../craap-fingerprint';
import { CURRENCY_PROFILES, CURRENCY_PROFILES_VERSION } from '../craap-currency-profiles';
import { CRAAP_DETERMINISTIC_RULESET_VERSION } from '../craap.engine';
import { sha256Canonical } from '../../config-canonicalizer';

const PROFILE = CURRENCY_PROFILES.TECHNOLOGICAL;

function baseInput(overrides: Partial<CraapFingerprintInput> = {}): CraapFingerprintInput {
  return {
    projectId: '11111111-1111-4111-8111-111111111111',
    processedItemId: '22222222-2222-4222-8222-222222222222',
    documentHash: 'raw-hash-1',
    publishedAt: '2026-01-15T00:00:00.000Z',
    monitoringType: 'TECHNOLOGICAL',
    currencyProfileName: PROFILE.name,
    currencyProfileVersion: CURRENCY_PROFILES_VERSION,
    thresholdsHash: currencyThresholdsHash(PROFILE),
    temporalKey: deriveCurrencyTemporalKey({
      publishedAt: '2026-01-15T00:00:00.000Z',
      profile: PROFILE,
      referenceDate: '2026-03-01T00:00:00.000Z',
    }),
    qualificationId: '33333333-3333-4333-8333-333333333333',
    qualificationDecision: 'KEEP',
    qualificationConfigHash: 'qualif-hash-1',
    qualificationConfigVersion: 1,
    qualificationEvaluatedAt: '2026-02-01T00:00:00.000Z',
    rulesetVersion: CRAAP_DETERMINISTIC_RULESET_VERSION,
    origin: 'PROPOSED_RULE',
    ...overrides,
  };
}

describe('CRAAP fingerprint (C3 / D19)', () => {
  it('est stable et ne dépend pas de l’ordre des clés', () => {
    const a = computeCraapInputFingerprint(baseInput());
    const b = computeCraapInputFingerprint({ ...baseInput() });
    expect(a).toBe(b);
    expect(a).toMatch(/^rule:sha256:[0-9a-f]{64}$/);
  });

  it('sha256Canonical seul renvoie 64 hex nus (N8a)', () => {
    expect(sha256Canonical({ a: 1 })).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each([
    ['publishedAt', { publishedAt: '2026-01-16T00:00:00.000Z' }],
    ['documentHash', { documentHash: 'raw-hash-2' }],
    ['qualificationId', { qualificationId: '33333333-3333-4333-8333-333333333334' }],
    ['qualificationDecision', { qualificationDecision: 'EXCLUDE' }],
    ['qualificationConfigHash', { qualificationConfigHash: 'qualif-hash-2' }],
    ['currencyProfileName', { currencyProfileName: 'DEFAULT' as const }],
    ['currencyProfileVersion', { currencyProfileVersion: 'v2' }],
    ['thresholdsHash', { thresholdsHash: 'other-thresholds' }],
    ['rulesetVersion', { rulesetVersion: 'craap-deterministic-v2' }],
    ['monitoringType', { monitoringType: 'STRATEGIC' }],
  ])('est sensible à un changement isolé de %s', (_label, overrides) => {
    const base = computeCraapInputFingerprint(baseInput());
    expect(computeCraapInputFingerprint(baseInput(overrides as any))).not.toBe(base);
  });

  it('aucune collision entre les quatre namespaces', () => {
    const fingerprints = (Object.keys(CRAAP_FINGERPRINT_NAMESPACES) as Array<
      keyof typeof CRAAP_FINGERPRINT_NAMESPACES
    >).map((origin) =>
      computeCraapInputFingerprint(
        baseInput({
          origin,
          operationId: origin === 'PROPOSED_RULE' ? null : 'operation-1',
        }),
      ),
    );
    expect(new Set(fingerprints).size).toBe(4);
    expect(fingerprints[0].startsWith('rule:')).toBe(true);
    expect(fingerprints[1].startsWith('llm:')).toBe(true);
    expect(fingerprints[2].startsWith('mixed:')).toBe(true);
    expect(fingerprints[3].startsWith('human:')).toBe(true);
  });

  it('D19 : deux corrections successives ont des empreintes distinctes, le rejeu est idempotent', () => {
    const b = computeCraapInputFingerprint(
      baseInput({ origin: 'HUMAN_CORRECTION', operationId: 'eval-a' }),
    );
    const c = computeCraapInputFingerprint(
      baseInput({ origin: 'HUMAN_CORRECTION', operationId: 'eval-b' }),
    );
    const replay = computeCraapInputFingerprint(
      baseInput({ origin: 'HUMAN_CORRECTION', operationId: 'eval-b' }),
    );
    expect(b).not.toBe(c);
    expect(replay).toBe(c);
  });

  it('exige une identité d’opération pour HUMAN_CORRECTION et la refuse pour PROPOSED_RULE', () => {
    expect(() =>
      computeCraapInputFingerprint(baseInput({ origin: 'HUMAN_CORRECTION' })),
    ).toThrow();
    expect(() =>
      computeCraapInputFingerprint(baseInput({ origin: 'PROPOSED_RULE', operationId: 'x' })),
    ).toThrow();
  });

  it('sentinelles explicites pour publishedAt absent ou invalide', () => {
    expect(deriveCurrencyTemporalKey({ publishedAt: null, profile: PROFILE, referenceDate: new Date() })).toBe(
      'NO_PUBLISHED_AT',
    );
    expect(
      deriveCurrencyTemporalKey({ publishedAt: 'pas-une-date', profile: PROFILE, referenceDate: new Date() }),
    ).toBe('INVALID_PUBLISHED_AT');
  });

  it('franchissement de frontière : clé temporelle différente, empreinte différente (D17)', () => {
    const published = '2025-01-01T00:00:00.000Z';
    const fresh = deriveCurrencyTemporalKey({
      publishedAt: published,
      profile: PROFILE,
      referenceDate: '2025-06-01T00:00:00.000Z',
    });
    const stale = deriveCurrencyTemporalKey({
      publishedAt: published,
      profile: PROFILE,
      referenceDate: '2029-06-01T00:00:00.000Z',
    });
    expect(fresh).not.toBe(stale);
    const a = computeCraapInputFingerprint(baseInput({ publishedAt: published, temporalKey: fresh }));
    const b = computeCraapInputFingerprint(baseInput({ publishedAt: published, temporalKey: stale }));
    expect(a).not.toBe(b);
  });
});
