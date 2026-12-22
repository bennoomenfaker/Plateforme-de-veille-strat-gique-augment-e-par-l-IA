import {
  CRAAP_CONFIG_SNAPSHOT_VERSION,
  buildCraapConfigSnapshot,
} from '../craap-config-snapshot';
import { CURRENCY_PROFILES, CURRENCY_PROFILES_VERSION } from '../craap-currency-profiles';
import { CRAAP_DETERMINISTIC_RULESET_VERSION } from '../craap.engine';
import { currencyThresholdsHash } from '../craap-fingerprint';

const PROFILE = CURRENCY_PROFILES.DEFAULT;

const INPUT = {
  projectId: '11111111-1111-4111-8111-111111111111',
  processedItemId: '22222222-2222-4222-8222-222222222222',
  documentHash: 'raw-hash-1',
  publishedAt: '2026-01-15T00:00:00.000Z',
  monitoringType: 'STRATEGIC',
  currencyProfileName: PROFILE.name,
  currencyProfileVersion: CURRENCY_PROFILES_VERSION,
  thresholdsHash: currencyThresholdsHash(PROFILE),
  temporalKey: 'boundary:published_at:2026-01-15T00:00:00.000Z',
  qualificationId: '33333333-3333-4333-8333-333333333333',
  qualificationDecision: 'REVIEW',
  qualificationConfigHash: 'qualif-hash-1',
  qualificationConfigVersion: 2,
  qualificationEvaluatedAt: '2026-02-01T00:00:00.000Z',
  rulesetVersion: CRAAP_DETERMINISTIC_RULESET_VERSION,
  origin: 'PROPOSED_RULE' as const,
  operationId: null,
  profile: PROFILE,
  fingerprint: 'rule:sha256:' + 'a'.repeat(64),
};

describe('CRAAP config snapshot (D19b / N17)', () => {
  it('est versionné et lisible (pas seulement un hash)', () => {
    const snapshot = buildCraapConfigSnapshot(INPUT);
    expect(snapshot.snapshot_version).toBe(CRAAP_CONFIG_SNAPSHOT_VERSION);
    expect(snapshot.monitoring_type).toBe('STRATEGIC');
    expect(snapshot.currency_profile).toMatchObject({
      name: 'DEFAULT',
      version: CURRENCY_PROFILES_VERSION,
      thresholds_hash: currencyThresholdsHash(PROFILE),
      fresh_max_months: PROFILE.freshMaxMonths,
      review_max_months: PROFILE.reviewMaxMonths,
    });
    expect(snapshot.qualification).toEqual({
      id: INPUT.qualificationId,
      decision: 'REVIEW',
      config_hash: 'qualif-hash-1',
      config_version: 2,
      evaluated_at: INPUT.qualificationEvaluatedAt,
    });
    expect(snapshot.ruleset_version).toBe(CRAAP_DETERMINISTIC_RULESET_VERSION);
    expect(snapshot.input_fingerprint).toBe(INPUT.fingerprint);
  });

  it('ne contient aucune sortie calculée', () => {
    const snapshot = buildCraapConfigSnapshot(INPUT);
    const keys = JSON.stringify(snapshot);
    for (const forbidden of ['score', 'rationale', 'status', 'anchors', 'limitations', 'unknowns']) {
      expect(keys).not.toContain(`"${forbidden}`);
    }
  });

  it('porte l’identité d’opération (D19a)', () => {
    const snapshot = buildCraapConfigSnapshot({
      ...INPUT,
      origin: 'HUMAN_CORRECTION',
      operationId: 'eval-a',
    });
    expect(snapshot.origin).toBe('HUMAN_CORRECTION');
    expect(snapshot.operation_id).toBe('eval-a');
  });
});
