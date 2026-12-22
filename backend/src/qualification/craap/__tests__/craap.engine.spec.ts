import { MonitoringType } from '../../../../generated/prisma';
import {
  CURRENCY_PROFILE_NAMES,
  CURRENCY_PROFILES,
  CURRENCY_PROFILES_VERSION,
  MONITORING_TYPE_CURRENCY_PROFILES,
  resolveCurrencyProfile,
} from '../craap-currency-profiles';
import {
  CRAAP_DETERMINISTIC_RULESET_VERSION,
  QualificationCandidate,
  computeCurrencyDimension,
  computeRelevanceDimension,
  selectCurrentQualification,
} from '../craap.engine';

const REFERENCE = new Date('2026-12-19T00:00:00.000Z');

function currency(
  publishedAt: Date | string | null | undefined,
  monitoringType: MonitoringType | string | null = 'COMPETITIVE',
) {
  return computeCurrencyDimension({ publishedAt, monitoringType, referenceDate: REFERENCE });
}

function qualification(overrides: Partial<QualificationCandidate> = {}): QualificationCandidate {
  return {
    id: 'qual-1',
    projectId: 'project-1',
    processedItemId: 'item-1',
    decision: 'KEEP',
    evaluatedAt: new Date('2026-11-01T00:00:00.000Z'),
    isSuperseded: false,
    ...overrides,
  };
}

describe('Profils Currency (P3)', () => {
  it('couvre exactement toutes les valeurs réelles de MonitoringType', () => {
    const enumValues = Object.values(MonitoringType).sort();
    expect(enumValues).toHaveLength(22);
    expect(Object.keys(MONITORING_TYPE_CURRENCY_PROFILES).sort()).toEqual(enumValues);
  });

  it('associe chaque MonitoringType à un profil connu, sans exception', () => {
    for (const value of Object.values(MonitoringType)) {
      const profile = resolveCurrencyProfile(value);
      expect(CURRENCY_PROFILE_NAMES).toContain(profile.name);
    }
  });

  it('place REGULATORY_LEGAL et STANDARDIZATION dans le profil réglementaire', () => {
    expect(resolveCurrencyProfile('REGULATORY_LEGAL').name).toBe('REGULATORY');
    expect(resolveCurrencyProfile('STANDARDIZATION').name).toBe('REGULATORY');
    expect(CURRENCY_PROFILES.REGULATORY.freshMaxMonths).toBe(24);
    expect(CURRENCY_PROFILES.REGULATORY.reviewMaxMonths).toBeNull();
  });

  it('applique le profil DEFAULT à un type absent ou inconnu', () => {
    expect(resolveCurrencyProfile(null).name).toBe('DEFAULT');
    expect(resolveCurrencyProfile(undefined).name).toBe('DEFAULT');
    expect(resolveCurrencyProfile('NOT_A_MONITORING_TYPE').name).toBe('DEFAULT');
  });

  it('expose une version de profils stable', () => {
    expect(CURRENCY_PROFILES_VERSION).toBe('craap-currency-profiles-v1');
  });
});

describe('Currency — calcul déterministe', () => {
  it('date récente : score 2, statut KNOWN, origine RULE', () => {
    const result = currency(new Date('2026-12-01T00:00:00.000Z'));
    expect(result.status).toBe('KNOWN');
    expect(result.score).toBe(2);
    expect(result.origin).toBe('RULE');
    expect(result.dimension).toBe('currency');
    expect(result.unknowns).toEqual([]);
    expect(result.limitations).toEqual([]);
    expect(result.profile).toEqual({
      name: 'COMPETITIVE',
      version: CURRENCY_PROFILES_VERSION,
    });
    expect(result.rulesetVersion).toBe(CRAAP_DETERMINISTIC_RULESET_VERSION);
  });

  it('date intermédiaire : score 1 avec limitation de fraîcheur', () => {
    const result = currency('2026-09-01T00:00:00.000Z');
    expect(result.status).toBe('KNOWN');
    expect(result.score).toBe(1);
    expect(result.limitations.join(' ')).toMatch(/Fraîcheur limite/);
  });

  it('date ancienne : score 1, jamais 0, limitation explicite', () => {
    const result = currency('2025-01-01T00:00:00.000Z');
    expect(result.status).toBe('KNOWN');
    expect(result.score).toBe(1);
    expect(result.limitations.join(' ')).toMatch(/Contenu ancien/);
    expect(result.rationale).toMatch(/L'ancienneté seule ne produit pas un score 0/);
  });

  it('date absente (null) : UNKNOWN, score null', () => {
    const result = currency(null);
    expect(result.status).toBe('UNKNOWN');
    expect(result.score).toBeNull();
    expect(result.unknowns).toEqual(['currency_published_at_missing']);
    expect(result.rationale).toMatch(/fetched_at/);
  });

  it('date absente (undefined) : UNKNOWN, score null', () => {
    const result = currency(undefined);
    expect(result.status).toBe('UNKNOWN');
    expect(result.score).toBeNull();
  });

  it('date invalide : UNKNOWN, score null', () => {
    const result = currency('pas-une-date');
    expect(result.status).toBe('UNKNOWN');
    expect(result.score).toBeNull();
    expect(result.unknowns).toEqual(['currency_published_at_invalid']);
  });

  it('date future : UNKNOWN, score null', () => {
    const result = currency('2027-06-01T00:00:00.000Z');
    expect(result.status).toBe('UNKNOWN');
    expect(result.score).toBeNull();
    expect(result.unknowns).toEqual(['currency_published_at_in_future']);
  });

  it('profil réglementaire : 24 mois restent frais, 30 mois passent à 1 sans score 0', () => {
    const fresh = currency('2025-01-01T00:00:00.000Z', 'REGULATORY_LEGAL');
    expect(fresh.profile?.name).toBe('REGULATORY');
    expect(fresh.score).toBe(2);

    const old = currency('2024-06-01T00:00:00.000Z', 'REGULATORY_LEGAL');
    expect(old.status).toBe('KNOWN');
    expect(old.score).toBe(1);
    expect(old.rationale).toMatch(/L'ancienneté seule ne produit pas un score 0/);
  });

  it('profil technologique : 18 mois = bande intermédiaire, 59 mois = contenu ancien', () => {
    const mid = currency('2025-06-01T00:00:00.000Z', 'TECHNOLOGICAL');
    expect(mid.profile?.name).toBe('TECHNOLOGICAL');
    expect(mid.score).toBe(1);

    const stale = currency('2022-01-01T00:00:00.000Z', 'TECHNOLOGICAL');
    expect(stale.score).toBe(1);
    expect(stale.limitations.join(' ')).toMatch(/Contenu ancien/);
  });

  it('profil scientifique : 47 mois = bande intermédiaire, 61 mois = ancien', () => {
    const mid = currency('2023-01-01T00:00:00.000Z', 'SCIENTIFIC');
    expect(mid.profile?.name).toBe('SCIENTIFIC');
    expect(mid.score).toBe(1);

    const stale = currency('2021-11-01T00:00:00.000Z', 'SCIENTIFIC');
    expect(stale.score).toBe(1);
    expect(stale.limitations.join(' ')).toMatch(/Contenu ancien/);
  });

  it('profil par défaut : type absent, calcul quand même déterministe', () => {
    const result = currency('2026-11-01T00:00:00.000Z', null);
    expect(result.profile?.name).toBe('DEFAULT');
    expect(result.status).toBe('KNOWN');
    expect(result.score).toBe(2);
  });

  it("n'utilise jamais fetched_at ni processed_at comme date de publication", () => {
    const result = currency(new Date('2026-12-01T00:00:00.000Z'));
    expect(result.signals).toEqual([
      'ProcessedItem.published_at',
      'Project.monitoring_type',
    ]);
    expect(JSON.stringify(result)).not.toMatch(/fetched_at|processed_at/);
  });

  it('les 22 MonitoringType produisent un score connu et jamais 0 pour un contenu très ancien', () => {
    const veryOld = '2010-01-01T00:00:00.000Z';
    for (const value of Object.values(MonitoringType)) {
      const recent = currency('2026-12-10T00:00:00.000Z', value);
      expect(recent.status).toBe('KNOWN');
      expect(recent.score).toBe(2);

      const old = currency(veryOld, value);
      expect(old.status).toBe('KNOWN');
      expect(old.score).toBe(1);
    }
  });

  it('accepte une date ISO en chaîne et une date de référence par défaut', () => {
    const result = computeCurrencyDimension({
      publishedAt: '2026-12-01T00:00:00.000Z',
      monitoringType: 'COMPETITIVE',
      referenceDate: REFERENCE,
    });
    expect(result.score).toBe(2);

    const withoutReference = computeCurrencyDimension({
      publishedAt: '2026-12-01T00:00:00.000Z',
      monitoringType: 'COMPETITIVE',
    });
    expect(withoutReference.status).toBe('KNOWN');
    expect([1, 2]).toContain(withoutReference.score);
  });
});

describe('Relevance — recopie de la qualification courante', () => {
  it('KEEP => 2', () => {
    const result = computeRelevanceDimension({ qualification: qualification() });
    expect(result.status).toBe('KNOWN');
    expect(result.score).toBe(2);
    expect(result.origin).toBe('RULE');
    expect(result.qualificationId).toBe('qual-1');
    expect(result.limitations).toEqual([]);
  });

  it('REVIEW => 1 avec limitation', () => {
    const result = computeRelevanceDimension({
      qualification: qualification({ decision: 'REVIEW' }),
    });
    expect(result.status).toBe('KNOWN');
    expect(result.score).toBe(1);
    expect(result.limitations.join(' ')).toMatch(/REVIEW/);
  });

  it('EXCLUDE => 0', () => {
    const result = computeRelevanceDimension({
      qualification: qualification({ decision: 'EXCLUDE' }),
    });
    expect(result.status).toBe('KNOWN');
    expect(result.score).toBe(0);
  });

  it('qualification absente => UNKNOWN, score null', () => {
    for (const value of [null, undefined]) {
      const result = computeRelevanceDimension({ qualification: value });
      expect(result.status).toBe('UNKNOWN');
      expect(result.score).toBeNull();
      expect(result.unknowns).toEqual(['relevance_qualification_missing']);
    }
  });

  it('qualification remplacée => UNKNOWN, score null', () => {
    const result = computeRelevanceDimension({
      qualification: qualification({ isSuperseded: true }),
    });
    expect(result.status).toBe('UNKNOWN');
    expect(result.score).toBeNull();
    expect(result.unknowns).toEqual(['relevance_qualification_superseded']);
  });

  it('décision absente ou illisible => UNKNOWN, score null', () => {
    for (const decision of [null, undefined, 'PEUT_ETRE']) {
      const result = computeRelevanceDimension({ qualification: qualification({ decision }) });
      expect(result.status).toBe('UNKNOWN');
      expect(result.score).toBeNull();
      expect(result.unknowns).toEqual(['relevance_qualification_invalid']);
    }
  });

  it('ne consulte aucun score de confiance LLM ni EnrichedItem.relevance_score', () => {
    const result = computeRelevanceDimension({
      qualification: qualification({ decision: 'REVIEW' }),
    });
    expect(result.signals).toEqual([
      'DocumentQualification.id=qual-1',
      'DocumentQualification.decision',
    ]);
    expect(JSON.stringify(result)).not.toMatch(/confidence|relevance_score/);
  });
});

describe('Sélection de la qualification courante', () => {
  it('choisit la plus récente non remplacée', () => {
    const current = selectCurrentQualification(
      [
        qualification({ id: 'old', evaluatedAt: new Date('2026-01-01T00:00:00.000Z') }),
        qualification({ id: 'new', evaluatedAt: new Date('2026-12-01T00:00:00.000Z') }),
      ],
      'project-1',
      'item-1',
    );
    expect(current?.id).toBe('new');
  });

  it('ignore une qualification remplacée plus récente', () => {
    const current = selectCurrentQualification(
      [
        qualification({ id: 'old', evaluatedAt: new Date('2026-01-01T00:00:00.000Z') }),
        qualification({
          id: 'replaced',
          evaluatedAt: new Date('2026-12-01T00:00:00.000Z'),
          isSuperseded: true,
        }),
      ],
      'project-1',
      'item-1',
    );
    expect(current?.id).toBe('old');
  });

  it('départage deux lignes de même date par identifiant décroissant', () => {
    const sameDate = new Date('2026-12-01T00:00:00.000Z');
    const current = selectCurrentQualification(
      [
        qualification({ id: 'aaa', evaluatedAt: sameDate }),
        qualification({ id: 'zzz', evaluatedAt: sameDate }),
      ],
      'project-1',
      'item-1',
    );
    expect(current?.id).toBe('zzz');
  });

  it("ignore une qualification d'un autre projet ou d'un autre document", () => {
    const current = selectCurrentQualification(
      [
        qualification({ id: 'other-project', projectId: 'project-2' }),
        qualification({ id: 'other-item', processedItemId: 'item-2' }),
      ],
      'project-1',
      'item-1',
    );
    expect(current).toBeNull();
  });

  it('aucune qualification exploitable => null', () => {
    expect(selectCurrentQualification([], 'project-1', 'item-1')).toBeNull();
  });
});
