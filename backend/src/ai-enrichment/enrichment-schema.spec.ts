import {
  EnrichmentValidationError,
  validateEnrichmentOutput,
} from './enrichment-schema';

function validPayload(): Record<string, any> {
  return {
    answer: 'La demande progresse sur le segment étudié.',
    summary: "L'article décrit une croissance modérée et des risques persistants.",
    entities: ['Entreprise A', 'Marché B'],
    topics: ['croissance', 'risque'],
    sentiment: 'POSITIF',
    relevance_score: 0.72,
    hypothesis_impact: 'PARTIALLY_SUPPORTED',
    confidence_score: 0.61,
    evidence: [
      {
        claim: 'La demande augmente de 12 % sur un an.',
        quote: 'La demande a augmenté de 12 % sur un an selon le rapport.',
        polarity: 'SUPPORT',
      },
    ],
  };
}

describe('validateEnrichmentOutput', () => {
  it('accepte une sortie complète et valide', () => {
    const out = validateEnrichmentOutput(validPayload());
    expect(out.sentiment).toBe('POSITIF');
    expect(out.relevance_score).toBe(0.72);
    expect(out.evidence).toHaveLength(1);
    expect(out.evidence[0].polarity).toBe('SUPPORT');
  });

  it('accepte une liste de preuves vide', () => {
    const payload = { ...validPayload(), evidence: [] };
    expect(validateEnrichmentOutput(payload).evidence).toEqual([]);
  });

  it('normalise la casse des enums autorisés', () => {
    const payload = {
      ...validPayload(),
      sentiment: 'positif',
      hypothesis_impact: 'supported',
      evidence: [
        { claim: 'c', quote: 'q', polarity: 'support' },
      ],
    };
    const out = validateEnrichmentOutput(payload);
    expect(out.sentiment).toBe('POSITIF');
    expect(out.hypothesis_impact).toBe('SUPPORTED');
    expect(out.evidence[0].polarity).toBe('SUPPORT');
  });

  it('rejette une racine non objet', () => {
    expect(() => validateEnrichmentOutput(null)).toThrow(
      EnrichmentValidationError,
    );
    expect(() => validateEnrichmentOutput([])).toThrow(
      EnrichmentValidationError,
    );
  });

  it('rejette les champs obligatoires manquants ou vides', () => {
    const noAnswer = validPayload();
    delete noAnswer.answer;
    expect(() => validateEnrichmentOutput(noAnswer)).toThrow(/answer/);

    expect(() =>
      validateEnrichmentOutput({ ...validPayload(), summary: '   ' }),
    ).toThrow(/summary/);

    expect(() =>
      validateEnrichmentOutput({ ...validPayload(), entities: 'pas un tableau' }),
    ).toThrow(/entities/);

    expect(() =>
      validateEnrichmentOutput({ ...validPayload(), topics: ['ok', 3] }),
    ).toThrow(/topics\[1\]/);
  });

  it('rejette les valeurs d’énumération non autorisées', () => {
    expect(() =>
      validateEnrichmentOutput({ ...validPayload(), sentiment: 'EXCELLENT' }),
    ).toThrow(/sentiment/);

    expect(() =>
      validateEnrichmentOutput({
        ...validPayload(),
        hypothesis_impact: 'PROBABLY_TRUE',
      }),
    ).toThrow(/hypothesis_impact/);
  });

  it('rejette les notes hors plage ou de mauvais type', () => {
    expect(() =>
      validateEnrichmentOutput({ ...validPayload(), relevance_score: 1.5 }),
    ).toThrow(/relevance_score/);

    expect(() =>
      validateEnrichmentOutput({ ...validPayload(), confidence_score: -0.1 }),
    ).toThrow(/confidence_score/);

    expect(() =>
      validateEnrichmentOutput({ ...validPayload(), relevance_score: '0.5' }),
    ).toThrow(/relevance_score/);

    expect(() =>
      validateEnrichmentOutput({ ...validPayload(), confidence_score: NaN }),
    ).toThrow(/confidence_score/);
  });

  it('rejette les preuves mal formées', () => {
    expect(() =>
      validateEnrichmentOutput({ ...validPayload(), evidence: 'non' }),
    ).toThrow(/evidence/);

    expect(() =>
      validateEnrichmentOutput({ ...validPayload(), evidence: ['texte'] }),
    ).toThrow(/evidence\[0\]/);

    expect(() =>
      validateEnrichmentOutput({
        ...validPayload(),
        evidence: [{ claim: '', quote: 'q', polarity: 'SUPPORT' }],
      }),
    ).toThrow(/evidence\[0\]\.claim/);

    expect(() =>
      validateEnrichmentOutput({
        ...validPayload(),
        evidence: [{ claim: 'c', quote: 'q', polarity: 'PEUT_ETRE' }],
      }),
    ).toThrow(/evidence\[0\]\.polarity/);
  });

  it('expose les problèmes détaillés sur l’erreur', () => {
    try {
      validateEnrichmentOutput({
        answer: 'ok',
        summary: 'ok',
        entities: [],
        topics: [],
        sentiment: 'INCONNU',
        relevance_score: 2,
        hypothesis_impact: 'OPEN',
        confidence_score: 0.5,
        evidence: [],
      });
      fail('une erreur était attendue');
    } catch (error) {
      expect(error).toBeInstanceOf(EnrichmentValidationError);
      const issues = (error as EnrichmentValidationError).issues;
      expect(issues.some((i) => i.includes('sentiment'))).toBe(true);
      expect(issues.some((i) => i.includes('relevance_score'))).toBe(true);
    }
  });
});
