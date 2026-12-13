import { EnrichmentValidationError } from './enrichment-schema';
import { buildFactualExtractionPrompt } from './prompt-templates/factual-extraction.prompt';
import { findExactQuote } from './quote-verification';
import { validateFactualExtractionOutput } from './two-stage-schema';

const DOC = [
  "Le marché tunisien de l'énergie solaire progresse de 12 % sur un an selon le rapport officiel.",
  'Les opérateurs se préparent à de nouvelles règles de raccordement.',
].join(' ');

function validPayload(): Record<string, any> {
  return {
    document: {
      subject: "Croissance du marché solaire tunisien",
      summary:
        "Le rapport officiel indique une croissance de 12 % sur un an. Les opérateurs anticipent de nouvelles règles.",
      themes: ['énergie solaire', 'réglementation'],
      actors: ['opérateurs'],
      organizations: ['autorité de régulation'],
    },
    facts: [
      {
        id: 'F1',
        statement: 'Le marché solaire progresse de 12 % sur un an.',
        description: null,
        dateOrPeriod: 'un an',
        actor: null,
        figures: ['12 %'],
        subjectMatter: 'énergie solaire',
      },
    ],
    citations: [
      {
        factId: 'F1',
        quote: "Le marché tunisien de l'énergie solaire progresse de 12 %",
        justification: 'Chiffre de croissance explicite.',
        hypothesisId: 'h-1',
        questionId: 'plan-1',
        polarity: 'SUPPORT',
      },
    ],
    relevance: {
      project: 'Scénario de croissance',
      objectiveIds: ['o-1'],
      axisIds: ['a-1'],
      hypothesisIds: ['h-1'],
      questionIds: ['plan-1'],
    },
    limits: {
      missing: [],
      ambiguities: [],
      unverifiable: [],
      noEvidence: false,
    },
  };
}

const ids = {
  objectiveIds: new Set(['o-1']),
  axisIds: new Set(['a-1']),
  hypothesisIds: new Set(['h-1']),
  questionIds: new Set(['plan-1']),
};

describe('buildFactualExtractionPrompt', () => {
  const base = {
    contextText: 'CONTEXTE DU PROJET DE VEILLE',
    title: 'Rapport solaire',
    content: DOC,
    sourceName: 'Portail officiel',
    sourceUrl: 'https://exemple.tn/rapport',
    publishedAt: '2026-11-01T00:00:00.000Z',
    collectedAt: '2026-11-02T00:00:00.000Z',
    question: 'Quelle est la croissance du segment solaire ?',
    hypothesis: 'La demande solaire augmente.',
    hypothesisId: 'h-1',
    questionId: 'plan-1',
  };

  it('transmet le contexte, la question, l’hypothèse et les règles anti-hallucination', () => {
    const prompt = buildFactualExtractionPrompt(base);
    expect(prompt).toContain('CONTEXTE DU PROJET DE VEILLE');
    expect(prompt).toContain('Quelle est la croissance du segment solaire ?');
    expect(prompt).toContain('La demande solaire augmente.');
    expect(prompt).toContain('anti-hallucination');
    expect(prompt).toContain('MOT POUR MOT');
    expect(prompt).toContain('"citations"');
    expect(prompt).toContain('limits');
    expect(prompt).toContain('h-1');
    expect(prompt).toContain('plan-1');
  });

  it('tronque le document pour borner la taille du prompt', () => {
    const prompt = buildFactualExtractionPrompt({
      ...base,
      content: 'x '.repeat(10000),
    });
    expect(prompt.length).toBeLessThan(20000);
    expect(prompt).toContain('CONTENU');
  });
});

describe('validateFactualExtractionOutput — étage 1', () => {
  it('accepte une extraction complète et valide', () => {
    const out = validateFactualExtractionOutput(validPayload(), ids);
    expect(out.facts).toHaveLength(1);
    expect(out.citations[0].factId).toBe('F1');
    expect(out.relevance.objectiveIds).toEqual(['o-1']);
    expect(out.limits.noEvidence).toBe(false);
  });

  it('accepte un document sans fact ni citation', () => {
    const payload = validPayload();
    payload.facts = [];
    payload.citations = [];
    payload.limits.noEvidence = true;
    payload.relevance = {
      project: null,
      objectiveIds: [],
      axisIds: [],
      hypothesisIds: [],
      questionIds: [],
    };
    const out = validateFactualExtractionOutput(payload, ids);
    expect(out.facts).toEqual([]);
    expect(out.citations).toEqual([]);
    expect(out.limits.noEvidence).toBe(true);
  });

  it('rejette une racine non-objet (JSON invalide)', () => {
    expect(() => validateFactualExtractionOutput([], ids)).toThrow(
      EnrichmentValidationError,
    );
    expect(() => validateFactualExtractionOutput(null, ids)).toThrow(
      /objet JSON requis/,
    );
  });

  it('rejette un champ obligatoire manquant', () => {
    const payload = validPayload();
    delete payload.document.summary;
    expect(() => validateFactualExtractionOutput(payload, ids)).toThrow(
      /document\.summary/,
    );

    const noLimits = validPayload();
    delete noLimits.limits;
    expect(() => validateFactualExtractionOutput(noLimits, ids)).toThrow(
      /limits/,
    );
  });

  it('rejette un mauvais type', () => {
    const payload = validPayload();
    payload.facts = 'pas un tableau';
    expect(() => validateFactualExtractionOutput(payload, ids)).toThrow(
      /facts: tableau requis/,
    );
  });

  it('rejette un identifiant de fait dupliqué', () => {
    const payload = validPayload();
    payload.facts.push({ ...payload.facts[0] });
    expect(() => validateFactualExtractionOutput(payload, ids)).toThrow(
      /dupliqué/,
    );
  });

  it('rejette une citation qui référence un fait inconnu', () => {
    const payload = validPayload();
    payload.citations[0].factId = 'F9';
    expect(() => validateFactualExtractionOutput(payload, ids)).toThrow(
      /fait inconnu/,
    );
  });

  it('rejette un identifiant hors du contexte projet', () => {
    const payload = validPayload();
    payload.relevance.objectiveIds = ['o-inconnu'];
    expect(() => validateFactualExtractionOutput(payload, ids)).toThrow(
      /identifiant inconnu du contexte/,
    );

    const badCitation = validPayload();
    badCitation.citations[0].hypothesisId = 'h-inconnue';
    expect(() => validateFactualExtractionOutput(badCitation, ids)).toThrow(
      /hypothèse inconnue du contexte/,
    );
  });

  it('rejette noEvidence=true combiné à des citations', () => {
    const payload = validPayload();
    payload.limits.noEvidence = true;
    expect(() => validateFactualExtractionOutput(payload, ids)).toThrow(
      /incompatible/,
    );
  });

  it('rejette une citation trop longue et une polarité invalide', () => {
    const longQuote = validPayload();
    longQuote.citations[0].quote = 'x'.repeat(700);
    expect(() => validateFactualExtractionOutput(longQuote, ids)).toThrow(
      /citation trop longue/,
    );

    const badPolarity = validPayload();
    badPolarity.citations[0].polarity = 'PEUT_ETRE';
    expect(() => validateFactualExtractionOutput(badPolarity, ids)).toThrow(
      /polarity/,
    );
  });

  it('rejette un identifiant de fait trop long', () => {
    const payload = validPayload();
    payload.facts[0].id = 'F'.repeat(300);
    expect(() => validateFactualExtractionOutput(payload, ids)).toThrow(
      /identifiant trop long/,
    );
  });
});

describe('findExactQuote — vérification anti-hallucination', () => {
  it('retrouve une citation exacte du document', () => {
    expect(
      findExactQuote(DOC, "progresse de 12 % sur un an selon le rapport"),
    ).toBe("progresse de 12 % sur un an selon le rapport");
  });

  it('rejette une citation reformulée ou inventée', () => {
    expect(
      findExactQuote(DOC, 'le marché solaire connaît une forte hausse'),
    ).toBeNull();
    expect(findExactQuote(DOC, 'citation totalement inventée hors document')).toBeNull();
  });

  it('rejette une citation trop courte pour être fiable', () => {
    expect(findExactQuote(DOC, '12 %')).toBeNull();
  });

  it('tolère les apostrophes typographiques et la casse', () => {
    expect(
      findExactQuote(
        DOC,
        'LE MARCHÉ TUNISIEN DE L’ÉNERGIE SOLAIRE PROGRESSE DE 12 %',
      ),
    ).not.toBeNull();
  });
});
