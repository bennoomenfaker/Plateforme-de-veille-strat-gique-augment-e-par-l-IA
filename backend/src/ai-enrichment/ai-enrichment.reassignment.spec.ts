import { AiEnrichmentService } from './ai-enrichment.service';
import { ProjectContext } from './project-context.types';
import { DEFAULT_QCV_CONFIG } from '../common/qcv-config';

const DOC = [
  "Le marché tunisien de l'énergie solaire progresse de 12 % sur un an selon le rapport officiel.",
  'Les opérateurs se préparent à de nouvelles règles de raccordement.',
].join(' ');

const QUOTE = "Le marché tunisien de l'énergie solaire progresse de 12 %";

function contextFixture(): ProjectContext {
  return {
    projectId: 'p-1',
    identity: {
      projectId: 'p-1',
      name: 'Projet Alpha',
      description: 'Veille solaire',
      problematique: 'Quels segments croissent ?',
      monitoringType: 'STRATEGIC',
      perimeters: [],
      competitors: [],
    },
    objectives: [{ id: 'o-1', content: 'Croissance', priority: 1 }],
    axes: [
      {
        id: 'a-1',
        name: 'Marché',
        description: null,
        priority: 1,
        objectiveId: 'o-1',
      },
    ],
    hypotheses: [
      {
        id: 'h-new',
        content: "La demande solaire augmente.",
        priority: 1,
        status: 'OPEN',
        axisId: 'a-1',
        objectiveId: 'o-1',
      },
    ],
    questions: [
      {
        id: 'plan-1',
        question: 'Quelle est la croissance du segment solaire ?',
        hypothesisId: 'h-new',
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
    absent: ['mots-clés métier', 'périmètres', 'concurrents'],
  };
}

function factualPayload() {
  return {
    document: {
      subject: 'Croissance du marché solaire',
      summary: 'Le rapport indique une croissance de 12 %.',
      themes: ['énergie solaire'],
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
        quote: QUOTE,
        justification: 'Chiffre de croissance explicite.',
        hypothesisId: 'h-new',
        questionId: 'plan-1',
        polarity: 'SUPPORT',
      },
    ],
    relevance: {
      project: 'Croissance',
      objectiveIds: ['o-1'],
      axisIds: ['a-1'],
      hypothesisIds: ['h-new'],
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

function strategicPayload() {
  return {
    analysis: {
      summary: 'La croissance soutient la dynamique du projet.',
      meaning: 'Le segment solaire reste favorable.',
      trend: 'croissance',
      consequences: ['Renforcer la conformité.'],
      objectiveIds: ['o-1'],
      hypothesisIds: ['h-new'],
      questionIds: ['plan-1'],
    },
    opportunities: [
      {
        statement: 'Capter la croissance',
        rationale: 'Le fait F1 chiffre une progression.',
        factIds: ['F1'],
        hypothesisIds: ['h-new'],
      },
    ],
    threats: [],
    risks: [],
    advantages: [],
    recommendations: [
      {
        statement: 'Accélérer sur le segment solaire',
        rationale: 'La progression de 12 % le justifie.',
        factIds: ['F1'],
        hypothesisIds: ['h-new'],
      },
    ],
    sentiment: 'POSITIF',
    relevance_score: 0.8,
    hypothesis_impact: 'SUPPORTED',
    confidence_score: 0.7,
    evidence_sufficient: true,
  };
}

function parseJson(raw: string) {
  try {
    const match = raw.match(/\{[\s\S]*\}/);
    return match ? JSON.parse(match[0]) : null;
  } catch {
    return null;
  }
}

function buildHarness() {
  const oldEvidence = {
    id: 'ev-old',
    enriched_item_id: 'e-1',
    hypothesis_id: 'h-old',
    project_id: 'p-1',
    analysis_version: 1,
    claim: 'Ancien fait',
    quote: QUOTE,
    polarity: 'SUPPORT',
    verified: true,
    weight: 0.72,
    relevance: 0.9,
    independence_key: 'ancien.tn',
    quote_hash: 'old-hash',
    is_official: true,
    reliability_grade: 'A',
  };
  let createdEvidence: any[] = [];

  const existingItem = {
    id: 'e-1',
    processed_item_id: 'item-1',
    project_id: 'p-1',
    hypothesis_id: 'h-old',
    analysis_version: 1,
    confidence_score: 0.4,
  };

  const savedItem = {
    id: 'e-1',
    processed_item_id: 'item-1',
    project_id: 'p-1',
    hypothesis_id: 'h-new',
    analysis_version: 2,
    confidence_score: 0.7,
  };

  const prisma: any = {
    projectHypothesis: { findFirst: jest.fn().mockResolvedValue({ id: 'h-new' }) },
    documentQualification: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'qual-1',
          processed_item_id: 'item-1',
          decision: 'KEEP',
          evaluated_at: new Date('2026-12-01'),
          created_at: new Date('2026-12-01'),
        },
      ]),
    },
    documentQualificationReview: { findMany: jest.fn().mockResolvedValue([]) },
    collectionPlan: { findMany: jest.fn().mockResolvedValue([{ id: 'plan-1' }]) },
    processedItem: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'item-1',
          project_id: 'p-1',
          collection_plan_id: 'plan-1',
          raw_item: { collection_plan_id: 'plan-1' },
          title: 'Rapport solaire',
          content_clean: DOC,
          content_excerpt: '',
          source_name: 'Portail officiel',
          source_url: 'https://exemple.tn/rapport',
          article_url: 'https://exemple.tn/rapport',
          published_at: new Date('2026-11-01'),
          processed_at: new Date('2026-11-02'),
        },
      ]),
    },
    aiEnrichmentJob: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: 'job-1' }),
      update: jest.fn().mockResolvedValue({}),
    },
    enrichmentAttempt: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ id: 'attempt-1' }),
      update: jest.fn().mockResolvedValue({}),
    },
    enrichedItemVersion: { upsert: jest.fn().mockResolvedValue({}) },
    enrichedItem: {
      findUnique: jest.fn().mockResolvedValue(existingItem),
      upsert: jest.fn().mockResolvedValue(savedItem),
      findMany: jest.fn().mockImplementation(({ where }: any) =>
        Promise.resolve(where?.hypothesis_id === 'h-new' ? [savedItem] : []),
      ),
    },
    evidence: {
      createMany: jest
        .fn()
        .mockImplementation(({ data }: any) => {
          createdEvidence = data.map((row: any, index: number) => ({
            id: `ev-new-${index}`,
            ...row,
          }));
          return Promise.resolve({ count: data.length });
        }),
      findMany: jest.fn().mockImplementation(({ where }: any) => {
        if (where?.hypothesis_id === 'h-old') return Promise.resolve([oldEvidence]);
        if (where?.hypothesis_id === 'h-new') return Promise.resolve(createdEvidence);
        return Promise.resolve([]);
      }),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
    },
    hypothesisEvaluation: { upsert: jest.fn().mockResolvedValue({}) },
  };

  const generate = jest
    .fn()
    .mockResolvedValueOnce(JSON.stringify(factualPayload()))
    .mockResolvedValueOnce(JSON.stringify(strategicPayload()));

  const llm: any = {
    generate,
    parseJsonResponse: jest.fn(parseJson),
    primaryModel: 'mock:model',
  };
  const sources: any = {
    resolveForUrl: jest.fn().mockResolvedValue({
      domain: 'exemple.tn',
      grade: 'B',
      score: 0.8,
      registry_id: 'src-1',
      version: 2,
      category: 'MEDIA',
      is_official: false,
      evaluated_at: new Date('2026-11-30'),
    }),
    getQcvConfig: jest
      .fn()
      .mockResolvedValue({ ...DEFAULT_QCV_CONFIG, minIndependent: 1 }),
  };
  const projectContext: any = {
    build: jest.fn().mockResolvedValue(contextFixture()),
    serialize: jest.fn().mockReturnValue('CONTEXTE'),
  };

  const service = new AiEnrichmentService(prisma, llm, sources, projectContext);
  return { service, prisma, sources, oldEvidence };
}

describe('E7 — réaffectation d’un élément enrichi et recalcul des deux hypothèses', () => {
  it('recalcule l’ancienne et la nouvelle hypothèse sans déplacer ni supprimer les preuves historiques', async () => {
    const { service, prisma, sources, oldEvidence } = buildHarness();

    const result = await service.enrichProject('p-1', true);
    expect(result).toMatchObject({ processed: 1, failed: 0 });

    // 1. L'ancienne version est archivée avant écrasement (preuve historique).
    expect(prisma.enrichedItemVersion.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          processed_item_id: 'item-1',
          hypothesis_id: 'h-old',
          analysis_version: 1,
        }),
      }),
    );

    // 2. La nouvelle version porte la nouvelle hypothèse et de nouvelles
    //    preuves ; aucune preuve existante n'est déplacée, modifiée ou supprimée.
    const savedData = prisma.enrichedItem.upsert.mock.calls[0][0].update;
    expect(savedData).toMatchObject({
      hypothesis_id: 'h-new',
      analysis_version: 2,
    });
    expect(prisma.evidence.createMany).toHaveBeenCalledTimes(1);
    const newRows = prisma.evidence.createMany.mock.calls[0][0].data;
    expect(newRows).toHaveLength(1);
    expect(newRows[0]).toMatchObject({
      hypothesis_id: 'h-new',
      analysis_version: 2,
      enriched_item_id: 'e-1',
    });
    expect(prisma.evidence.update).not.toHaveBeenCalled();
    expect(prisma.evidence.updateMany).not.toHaveBeenCalled();
    expect(prisma.evidence.delete).not.toHaveBeenCalled();
    expect(prisma.evidence.deleteMany).not.toHaveBeenCalled();
    expect(oldEvidence.hypothesis_id).toBe('h-old');
    expect(oldEvidence.analysis_version).toBe(1);

    // 3. Les deux évaluations sont recalculées, chacune avec ses propres preuves.
    const upserts = prisma.hypothesisEvaluation.upsert.mock.calls.map(
      (call: any) => call[0],
    );
    const oldEval = upserts.find(
      (call: any) => call.where.hypothesis_id === 'h-old',
    );
    const newEval = upserts.find(
      (call: any) => call.where.hypothesis_id === 'h-new',
    );
    expect(oldEval).toBeTruthy();
    expect(newEval).toBeTruthy();

    // L'élément n'est plus rattaché à l'ancienne hypothèse : son ancienne
    // preuve (v1) n'est pas comptée dans l'ancienne évaluation.
    expect(oldEval.update).toMatchObject({
      status: 'OPEN',
      status_reason: 'NO_EVIDENCE',
      evidence_count: 0,
      verified_evidence_count: 0,
    });

    // La nouvelle hypothèse compte exactement la nouvelle preuve (v2), une fois.
    expect(newEval.update).toMatchObject({
      status: 'SUPPORTED',
      status_reason: 'SUPPORTED',
      evidence_count: 1,
      verified_evidence_count: 1,
      support_count: 1,
      against_count: 0,
    });
    expect(newEval.update.analysis_version).toBe(2);

    // Le recalcul de l'ancienne hypothèse relit bien ses preuves historiques
    // sans jamais les rattacher à la nouvelle.
    const oldEvidenceQuery = prisma.evidence.findMany.mock.calls.find(
      (call: any) => call[0]?.where?.hypothesis_id === 'h-old',
    );
    expect(oldEvidenceQuery).toBeTruthy();
    expect(sources.getQcvConfig).toHaveBeenCalledWith('p-1');
    expect(sources.getQcvConfig.mock.calls.length).toBeGreaterThanOrEqual(1);
  });
});
