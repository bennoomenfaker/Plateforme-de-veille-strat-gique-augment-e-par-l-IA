import { EnrichmentValidationError } from './enrichment-schema';
import { buildStrategicAnalysisPrompt } from './prompt-templates/strategic-analysis.prompt';
import {
  FactualFact,
  validateStrategicAnalysisOutput,
} from './two-stage-schema';

const facts: FactualFact[] = [
  {
    id: 'F1',
    statement: 'Le marché solaire progresse de 12 % sur un an.',
    description: null,
    dateOrPeriod: 'un an',
    actor: null,
    figures: ['12 %'],
    subjectMatter: 'énergie solaire',
  },
  {
    id: 'F2',
    statement: 'Les règles de raccordement vont changer.',
    description: null,
    dateOrPeriod: null,
    actor: "autorité de régulation",
    figures: [],
    subjectMatter: 'règlementation',
  },
];

const ids = {
  objectiveIds: new Set(['o-1']),
  axisIds: new Set(['a-1']),
  hypothesisIds: new Set(['h-1']),
  questionIds: new Set(['plan-1']),
};

function validPayload(): Record<string, any> {
  return {
    analysis: {
      summary:
        'La croissance du marché solaire confirme une dynamique favorable, mais la réglementation change.',
      meaning:
        'Le projet peut capter la croissance à condition de suivre les nouvelles règles.',
      trend: 'croissance modérée',
      consequences: ['Besoin de conformité renforcée.'],
      objectiveIds: ['o-1'],
      hypothesisIds: ['h-1'],
      questionIds: ['plan-1'],
    },
    opportunities: [
      {
        statement: 'Croissance du segment solaire',
        rationale: 'Le document chiffre une progression de 12 %.',
        factIds: ['F1'],
        hypothesisIds: ['h-1'],
      },
    ],
    threats: [
      {
        statement: 'Durcissement réglementaire',
        rationale: 'De nouvelles règles de raccordement sont annoncées.',
        factIds: ['F2'],
        hypothesisIds: ['h-1'],
      },
    ],
    risks: [
      {
        statement: 'Retard de conformité',
        rationale: 'Les opérateurs doivent adapter leurs installations.',
        factIds: ['F2'],
        hypothesisIds: [],
      },
    ],
    advantages: [],
    recommendations: [
      {
        statement: 'Anticiper la mise en conformité',
        rationale: 'Réduire le risque réglementaire identifié par les faits.',
        factIds: ['F2'],
        hypothesisIds: ['h-1'],
      },
    ],
    sentiment: 'POSITIF',
    relevance_score: 0.82,
    hypothesis_impact: 'PARTIALLY_SUPPORTED',
    confidence_score: 0.68,
    evidence_sufficient: true,
  };
}

const verified = new Set(['F1', 'F2']);

describe('buildStrategicAnalysisPrompt', () => {
  it('ne transmet que les faits et citations vérifiés, jamais le document brut', () => {
    const prompt = buildStrategicAnalysisPrompt({
      contextText: 'CONTEXTE DU PROJET DE VEILLE',
      question: 'Quelle est la croissance du segment solaire ?',
      hypothesis: 'La demande solaire augmente.',
      facts,
      citations: [
        {
          factId: 'F1',
          quote: 'progresse de 12 % sur un an',
          justification: 'chiffre exact',
          hypothesisId: 'h-1',
          questionId: 'plan-1',
          polarity: 'SUPPORT',
        },
      ],
      limits: {
        missing: [],
        ambiguities: [],
        unverifiable: [],
        noEvidence: false,
      },
    });

    expect(prompt).toContain('FAITS VÉRIFIÉS');
    expect(prompt).toContain('"F1"');
    expect(prompt).toContain('progresse de 12 % sur un an');
    expect(prompt).toContain('Chaque élément');
    expect(prompt).toContain('"factIds"');
    expect(prompt).toContain('evidence_sufficient');
    // Aucun contenu d'article brut n'est transmis.
    expect(prompt).not.toContain('<article>');
  });
});

describe('validateStrategicAnalysisOutput — étage 2', () => {
  it('accepte une analyse dont chaque conclusion cite des faits vérifiés', () => {
    const out = validateStrategicAnalysisOutput(validPayload(), {
      verifiedFactIds: verified,
      ids,
    });
    expect(out.opportunities[0].factIds).toEqual(['F1']);
    expect(out.threats[0].factIds).toEqual(['F2']);
    expect(out.recommendations[0].factIds).toEqual(['F2']);
    expect(out.evidence_sufficient).toBe(true);
  });

  it('accepte une information neutre : aucune conclusion stratégique', () => {
    const payload = validPayload();
    payload.opportunities = [];
    payload.threats = [];
    payload.risks = [];
    payload.advantages = [];
    payload.recommendations = [];
    payload.sentiment = 'NEUTRE';

    const out = validateStrategicAnalysisOutput(payload, {
      verifiedFactIds: verified,
      ids,
    });
    expect(out.opportunities).toEqual([]);
    expect(out.sentiment).toBe('NEUTRE');
  });

  it('rejette une recommandation sans fait vérifié', () => {
    const payload = validPayload();
    payload.recommendations[0].factIds = ['F3'];
    expect(() =>
      validateStrategicAnalysisOutput(payload, {
        verifiedFactIds: verified,
        ids,
      }),
    ).toThrow(/fait sans citation vérifiée/);
  });

  it('rejette une conclusion sans aucun factId', () => {
    const payload = validPayload();
    payload.opportunities[0].factIds = [];
    expect(() =>
      validateStrategicAnalysisOutput(payload, {
        verifiedFactIds: verified,
        ids,
      }),
    ).toThrow(/au moins un fait vérifié requis/);
  });

  it('rejette une conclusion fondée sur un fait non vérifié', () => {
    const payload = validPayload();
    payload.threats[0].factIds = ['F2'];
    expect(() =>
      validateStrategicAnalysisOutput(payload, {
        verifiedFactIds: new Set(['F1']),
        ids,
      }),
    ).toThrow(/F2/);
  });

  it('rejette evidence_sufficient=false avec des conclusions non vides', () => {
    const payload = validPayload();
    payload.evidence_sufficient = false;
    expect(() =>
      validateStrategicAnalysisOutput(payload, {
        verifiedFactIds: verified,
        ids,
      }),
    ).toThrow(/incompatible avec des conclusions non vides/);
  });

  it('rejette evidence_sufficient=true sans aucun fait vérifié', () => {
    const payload = validPayload();
    payload.opportunities = [];
    payload.threats = [];
    payload.risks = [];
    payload.advantages = [];
    payload.recommendations = [];
    expect(() =>
      validateStrategicAnalysisOutput(payload, {
        verifiedFactIds: new Set(),
        ids,
      }),
    ).toThrow(/sans aucun fait vérifié/);
  });

  it('rejette un identifiant d’hypothèse hors contexte', () => {
    const payload = validPayload();
    payload.analysis.hypothesisIds = ['h-inconnue'];
    expect(() =>
      validateStrategicAnalysisOutput(payload, {
        verifiedFactIds: verified,
        ids,
      }),
    ).toThrow(/identifiant inconnu du contexte/);
  });

  it('rejette les valeurs numériques hors plage', () => {
    const badRelevance = validPayload();
    badRelevance.relevance_score = 1.4;
    expect(() =>
      validateStrategicAnalysisOutput(badRelevance, {
        verifiedFactIds: verified,
        ids,
      }),
    ).toThrow(/entre 0 et 1/);

    const badConfidence = validPayload();
    badConfidence.confidence_score = -0.2;
    expect(() =>
      validateStrategicAnalysisOutput(badConfidence, {
        verifiedFactIds: verified,
        ids,
      }),
    ).toThrow(/entre 0 et 1/);
  });

  it('accepte confidence_score nul (jamais fabriquée)', () => {
    const payload = validPayload();
    payload.confidence_score = null;
    const out = validateStrategicAnalysisOutput(payload, {
      verifiedFactIds: verified,
      ids,
    });
    expect(out.confidence_score).toBeNull();
  });

  it('rejette une sortie JSON invalide ou une racine non-objet', () => {
    expect(() =>
      validateStrategicAnalysisOutput('pas un objet', {
        verifiedFactIds: verified,
        ids,
      }),
    ).toThrow(EnrichmentValidationError);

    expect(() =>
      validateStrategicAnalysisOutput({}, { verifiedFactIds: verified, ids }),
    ).toThrow(/analysis/);
  });

  it('rejette une structure inattendue (analyse non objet)', () => {
    const payload = validPayload();
    payload.analysis = ['mauvais'];
    expect(() =>
      validateStrategicAnalysisOutput(payload, {
        verifiedFactIds: verified,
        ids,
      }),
    ).toThrow(/analysis: objet requis/);
  });
});
