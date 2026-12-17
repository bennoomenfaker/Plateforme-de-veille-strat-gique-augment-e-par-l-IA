import {
  DEFAULT_QCV_CONFIG,
  evaluateQcv,
  QcvEvidenceInput,
} from './qcv-status';

const config = { ...DEFAULT_QCV_CONFIG, minIndependent: 3 };

function ev(
  partial: Partial<QcvEvidenceInput> & { polarity: any },
): QcvEvidenceInput {
  return {
    weight: 0.5 * 0.9,
    relevance: 0.9,
    independence_key: 'example.com',
    quote_hash: Math.random().toString(36).slice(2),
    is_official: false,
    reliability_grade: 'C',
    ...partial,
  };
}

describe('evaluateQcv — cinq cas de discernement', () => {
  it('1. source fiable mais information non pertinente : n’évalue pas l’hypothèse', () => {
    const out = evaluateQcv(
      [
        ev({
          polarity: 'SUPPORT',
          weight: 0.9 * 0.2,
          relevance: 0.2,
          independence_key: 'legislation.tn',
          reliability_grade: 'A',
          is_official: true,
        }),
      ],
      config,
    );
    expect(out.status).toBe('NEEDS_MORE_RESEARCH');
    expect(out.statusReason).toBe('LOW_RELEVANCE_ONLY');
    expect(out.excludedLowRelevance).toBe(1);
    expect(out.weightedScore).toBeNull();
  });

  it('2. source peu connue mais pertinente : compte comme une voix', () => {
    const out = evaluateQcv(
      [
        ev({ polarity: 'SUPPORT', independence_key: 'inconnu-a.tn', quote_hash: 'q1', reliability_grade: 'UNKNOWN', weight: 0.5 * 0.9 }),
        ev({ polarity: 'SUPPORT', independence_key: 'inconnu-b.tn', quote_hash: 'q2', reliability_grade: 'UNKNOWN', weight: 0.5 * 0.9 }),
        ev({ polarity: 'SUPPORT', independence_key: 'inconnu-c.tn', quote_hash: 'q3', reliability_grade: 'UNKNOWN', weight: 0.5 * 0.9 }),
      ],
      config,
    );
    expect(out.independentCount).toBe(3);
    expect(out.weightedScore).toBeCloseTo(1);
    expect(out.status).toBe('SUPPORTED');
    expect(out.statusReason).toBe('SUPPORTED');
  });

  it('3. plusieurs médias reprenant le même communiqué : une seule voix', () => {
    const out = evaluateQcv(
      [
        ev({ polarity: 'SUPPORT', independence_key: 'media-a.tn', quote_hash: 'meme-communique' }),
        ev({ polarity: 'SUPPORT', independence_key: 'media-b.tn', quote_hash: 'meme-communique' }),
        ev({ polarity: 'SUPPORT', independence_key: 'media-c.tn', quote_hash: 'meme-communique' }),
      ],
      config,
    );
    expect(out.independentCount).toBe(1);
    expect(out.status).toBe('NEEDS_MORE_RESEARCH');
    expect(out.statusReason).toBe('SINGLE_SOURCE_ONLY');
  });

  it('4. plusieurs sources indépendantes confirmant : conclusion autorisée', () => {
    const out = evaluateQcv(
      [
        ev({ polarity: 'SUPPORT', independence_key: 'a.tn', quote_hash: 'qa' }),
        ev({ polarity: 'SUPPORT', independence_key: 'b.tn', quote_hash: 'qb' }),
        ev({ polarity: 'SUPPORT', independence_key: 'c.tn', quote_hash: 'qc' }),
      ],
      config,
    );
    expect(out.independentCount).toBe(3);
    expect(out.status).toBe('SUPPORTED');
  });

  it('5. deux sources fiables contradictoires : non conclusif explicite', () => {
    const out = evaluateQcv(
      [
        ev({ polarity: 'SUPPORT', independence_key: 'fiable-a.tn', quote_hash: 'qa', reliability_grade: 'B', weight: 0.75 * 0.9 }),
        ev({ polarity: 'CONTRADICT', independence_key: 'fiable-b.tn', quote_hash: 'qb', reliability_grade: 'B', weight: 0.75 * 0.9 }),
      ],
      config,
    );
    expect(out.independentCount).toBe(2);
    expect(out.status).toBe('NEEDS_MORE_RESEARCH');
    expect(out.statusReason).toBe('MIXED');
    expect(out.weightedScore).toBeCloseTo(0);
  });
});

describe('evaluateQcv — garde-fous complémentaires', () => {
  it('distingue « aucune preuve » de « preuves neutres »', () => {
    const none = evaluateQcv([], config);
    expect(none.statusReason).toBe('NO_EVIDENCE');
    expect(none.status).toBe('OPEN');

    const neutral = evaluateQcv(
      [
        ev({ polarity: 'NEUTRAL', independence_key: 'a.tn', quote_hash: 'qa' }),
        ev({ polarity: 'NEUTRAL', independence_key: 'b.tn', quote_hash: 'qb' }),
        ev({ polarity: 'NEUTRAL', independence_key: 'c.tn', quote_hash: 'qc' }),
      ],
      config,
    );
    expect(neutral.weightedScore).toBe(0);
    expect(neutral.statusReason).toBe('NEUTRAL_ONLY');
  });

  it('une source officielle unique peut suffire si le projet l’autorise', () => {
    const single = [
      ev({
        polarity: 'SUPPORT',
        independence_key: 'legislation.tn',
        quote_hash: 'texte',
        reliability_grade: 'A',
        is_official: true,
        weight: 0.9 * 0.9,
      }),
    ];
    const allowed = evaluateQcv(single, {
      ...config,
      allowSingleOfficial: true,
      officialMinGrade: 'A',
    });
    expect(allowed.status).toBe('SUPPORTED');

    const refused = evaluateQcv(single, {
      ...config,
      allowSingleOfficial: false,
    });
    expect(refused.status).toBe('NEEDS_MORE_RESEARCH');
    expect(refused.statusReason).toBe('SINGLE_SOURCE_ONLY');
  });

  it('respecte un seuil d’indépendance propre au projet', () => {
    const two = [
      ev({ polarity: 'SUPPORT', independence_key: 'a.tn', quote_hash: 'qa' }),
      ev({ polarity: 'SUPPORT', independence_key: 'b.tn', quote_hash: 'qb' }),
    ];
    expect(evaluateQcv(two, { ...config, minIndependent: 2 }).status).toBe(
      'SUPPORTED',
    );
    expect(evaluateQcv(two, { ...config, minIndependent: 3 }).statusReason).toBe(
      'INSUFFICIENT_INDEPENDENT_SOURCES',
    );
  });

  it('respecte les seuils configurables supported / partiallySupported', () => {
    const mixed = [
      ev({
        polarity: 'SUPPORT',
        independence_key: 'a.tn',
        quote_hash: 'qa',
        weight: 0.75 * 0.9,
      }),
      ev({
        polarity: 'CONTRADICT',
        independence_key: 'b.tn',
        quote_hash: 'qb',
        weight: 0.25 * 0.9,
      }),
    ];
    // Score pondéré = 0.5 : SUPPORTED avec les seuils par défaut.
    const defaultOut = evaluateQcv(mixed, {
      ...config,
      minIndependent: 2,
    });
    expect(defaultOut.weightedScore).toBeCloseTo(0.5);
    expect(defaultOut.status).toBe('SUPPORTED');

    const customOut = evaluateQcv(mixed, {
      ...config,
      minIndependent: 2,
      thresholds: { supported: 0.6, partiallySupported: 0.3, contradicted: -0.4 },
    });
    expect(customOut.status).toBe('PARTIALLY_SUPPORTED');
  });

  it('respecte le seuil contradicted configurable', () => {
    const mixed = [
      ev({
        polarity: 'SUPPORT',
        independence_key: 'a.tn',
        quote_hash: 'qa',
        weight: 0.2 * 0.9,
      }),
      ev({
        polarity: 'CONTRADICT',
        independence_key: 'b.tn',
        quote_hash: 'qb',
        weight: 0.8 * 0.9,
      }),
    ];
    const defaultOut = evaluateQcv(mixed, { ...config, minIndependent: 2 });
    expect(defaultOut.weightedScore).toBeCloseTo(-0.6);
    expect(defaultOut.status).toBe('CONTRADICTED');

    const strictOut = evaluateQcv(mixed, {
      ...config,
      minIndependent: 2,
      thresholds: { supported: 0.4, partiallySupported: 0.1, contradicted: -0.8 },
    });
    expect(strictOut.status).toBe('NEEDS_MORE_RESEARCH');
  });

  it('exige minExploitable preuves exploitables', () => {
    const one = [
      ev({
        polarity: 'SUPPORT',
        independence_key: 'legislation.tn',
        quote_hash: 'texte',
        reliability_grade: 'A',
        is_official: true,
        weight: 0.9 * 0.9,
      }),
    ];
    const out = evaluateQcv(one, { ...config, minExploitable: 2 });
    expect(out.exploitableCount).toBe(1);
    expect(out.status).toBe('NEEDS_MORE_RESEARCH');
    expect(out.statusReason).toBe('INSUFFICIENT_EXPLOITABLE_EVIDENCE');
  });
});
