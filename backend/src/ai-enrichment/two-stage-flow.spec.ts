import { EnrichmentValidationError } from './enrichment-schema';
import { AiEnrichmentService } from './ai-enrichment.service';

const DOC = [
  "Le marché tunisien de l'énergie solaire progresse de 12 % sur un an selon le rapport officiel.",
  'Les opérateurs se préparent à de nouvelles règles de raccordement.',
].join(' ');

function factualPayload() {
  return {
    document: {
      subject: 'Croissance solaire',
      summary: 'Le rapport officiel mesure une hausse de 12 %.',
      themes: ['énergie solaire'],
      actors: [],
      organizations: [],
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
      {
        id: 'F2',
        statement: 'Un fait inventé sans citation réelle.',
        description: null,
        dateOrPeriod: null,
        actor: null,
        figures: [],
        subjectMatter: null,
      },
    ],
    citations: [
      {
        factId: 'F1',
        quote: "progresse de 12 % sur un an selon le rapport",
        justification: 'Chiffre explicite.',
        hypothesisId: 'h-1',
        questionId: 'plan-1',
        polarity: 'SUPPORT',
      },
      {
        factId: 'F2',
        quote: 'cette citation est totalement inventée hors du document',
        justification: 'fausse.',
        hypothesisId: 'h-1',
        questionId: 'plan-1',
        polarity: 'NEUTRAL',
      },
    ],
    relevance: {
      project: 'croissance',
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

function strategicPayload(factIds: string[] = ['F1']) {
  return {
    analysis: {
      summary: 'La croissance confirme la dynamique.',
      meaning: 'Le segment accélère.',
      trend: 'hausse',
      consequences: ['Renforcer la veille'],
      objectiveIds: ['o-1'],
      hypothesisIds: ['h-1'],
      questionIds: ['plan-1'],
    },
    opportunities: [
      {
        statement: 'Opportunité de croissance',
        rationale: 'Le fait mesuré la soutient.',
        factIds,
        hypothesisIds: ['h-1'],
      },
    ],
    threats: [],
    risks: [],
    advantages: [],
    recommendations: [],
    sentiment: 'POSITIF',
    relevance_score: 0.8,
    hypothesis_impact: 'SUPPORTED',
    confidence_score: null,
    evidence_sufficient: true,
  };
}

function buildService(strategic: any) {
  const prisma: any = {};
  const responses = [JSON.stringify(factualPayload()), JSON.stringify(strategic)];
  const prompts: string[] = [];
  const llm: any = {
    primaryModel: 'mock-model',
    generate: jest.fn(async (prompt: string) => {
      prompts.push(prompt);
      return responses.shift();
    }),
    parseJsonResponse: (raw: string) => {
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    },
  };
  const registry: any = {};
  const projectContext: any = {
    serialize: jest.fn(() => 'CTX-PROJET'),
  };
  const service = new AiEnrichmentService(prisma, llm, registry, projectContext);
  return { service, llm, prompts };
}

function context(overrides: Record<string, any> = {}) {
  return {
    projectId: 'p-1',
    identity: {
      projectId: 'p-1',
      name: 'Projet',
      description: null,
      problematique: null,
      monitoringType: 'STRATEGIC',
      perimeters: [],
      competitors: [],
    },
    objectives: [{ id: 'o-1', content: 'Objectif', priority: 1 }],
    axes: [{ id: 'a-1', name: 'Axe', description: null, priority: 1, objectiveId: 'o-1' }],
    hypotheses: [
      {
        id: 'h-1',
        content: 'La demande augmente.',
        priority: 1,
        status: 'OPEN',
        axisId: 'a-1',
        objectiveId: 'o-1',
      },
    ],
    questions: [
      {
        id: 'plan-1',
        question: 'Quelle croissance ?',
        hypothesisId: 'h-1',
        axisId: 'a-1',
        objectiveId: 'o-1',
        priority: 1,
        frequency: 'DAILY',
        isActive: true,
      },
    ],
    keywords: [],
    availability: {
      objectives: true,
      axes: true,
      hypotheses: true,
      questions: true,
      keywords: false,
      perimeters: false,
      competitors: false,
    },
    absent: [],
    ...overrides,
  };
}

const item = {
  id: 'item-1',
  title: 'Rapport solaire',
  content_clean: DOC,
  content_excerpt: '',
  source_name: 'Portail officiel',
  article_url: 'https://exemple.tn/rapport',
  source_url: null,
  published_at: new Date('2026-11-01'),
  processed_at: new Date('2026-11-02'),
};

function runArgs(overrides: Record<string, any> = {}) {
  return {
    item,
    projectId: 'p-1',
    planId: 'plan-1',
    question: 'Quelle croissance ?',
    hypothesis: 'La demande augmente.',
    hypothesisId: 'h-1',
    context: context(),
    ...overrides,
  };
}

describe('AiEnrichmentService — flux à deux étages (T-5.9)', () => {
  it('écarte les citations inventées et ne transmet que les faits vérifiés à l’étage 2', async () => {
    const { service, prompts } = buildService(strategicPayload(['F1']));

    const result = await (service as any).enrichItemWithTwoStages(runArgs());

    expect(prompts).toHaveLength(2);
    expect(result.verifiedCount).toBe(1);
    expect(result.rejectedCount).toBe(1);
    expect(result.hypothesisId).toBe('h-1');
    // Les faits/analyses persistés ne contiennent que la citation vérifiée.
    expect(result.parsed.evidence).toHaveLength(1);
    expect(result.parsed.evidence[0].claim).toContain('progresse de 12 %');
    expect(result.rawAnalysis.factual.citations).toHaveLength(1);
    // Le prompt de l'étage 2 ne contient pas le fait non vérifié F2.
    expect(prompts[1]).toContain('F1');
    expect(prompts[1]).not.toContain('F2');
    expect(prompts[0]).toContain('CTX-PROJET');
  });

  it('rejette une analyse stratégique qui s’appuie sur un fait non vérifié', async () => {
    const { service } = buildService(strategicPayload(['F2']));

    await expect(
      (service as any).enrichItemWithTwoStages(runArgs()),
    ).rejects.toBeInstanceOf(EnrichmentValidationError);
  });

  it('rejette une sortie de l’étage 1 invalide sans appeler l’étage 2', async () => {
    const { service, prompts } = buildService(strategicPayload(['F1']));
    // Première réponse : JSON invalide → aucune analyse persistable.
    (service as any).llm.generate = jest.fn(async (prompt: string) => {
      prompts.push(prompt);
      return 'pas du json';
    });

    await expect(
      (service as any).enrichItemWithTwoStages(runArgs()),
    ).rejects.toBeInstanceOf(EnrichmentValidationError);
    expect(prompts).toHaveLength(1);
  });
});
