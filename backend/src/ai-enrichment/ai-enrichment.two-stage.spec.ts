import { BadRequestException } from '@nestjs/common';
import { AiEnrichmentService } from './ai-enrichment.service';
import { ProjectContext } from './project-context.types';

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
        id: 'h-1',
        content: 'La demande solaire augmente.',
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
    absent: ['mots-clés métier', 'périmètres', 'concurrents'],
  };
}

function factualPayload(overrides: Record<string, any> = {}) {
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
        hypothesisId: 'h-1',
        questionId: 'plan-1',
        polarity: 'SUPPORT',
      },
    ],
    relevance: {
      project: 'Croissance',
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
    ...overrides,
  };
}

function strategicPayload(factIds: string[] = ['F1']) {
  return {
    analysis: {
      summary: 'La croissance soutient la dynamique du projet.',
      meaning: 'Le segment solaire reste favorable.',
      trend: 'croissance',
      consequences: ['Renforcer la conformité.'],
      objectiveIds: ['o-1'],
      hypothesisIds: ['h-1'],
      questionIds: ['plan-1'],
    },
    opportunities: [
      {
        statement: 'Capter la croissance',
        rationale: 'Le fait F1 chiffre une progression.',
        factIds,
        hypothesisIds: ['h-1'],
      },
    ],
    threats: [],
    risks: [],
    advantages: [],
    recommendations: [
      {
        statement: 'Accélérer sur le segment solaire',
        rationale: 'La progression de 12 % le justifie.',
        factIds,
        hypothesisIds: ['h-1'],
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

function buildHarness(options: { generate: jest.Mock; context?: ProjectContext }) {
  const context = options.context ?? contextFixture();

  const prisma: any = {
    projectHypothesis: { findFirst: jest.fn().mockResolvedValue({ id: 'h-1' }) },
    // P0.1 — tous les documents du harness sont qualifiés KEEP par défaut.
    documentQualification: {
      findMany: jest.fn().mockImplementation(({ where }: any) => {
        const ids: string[] = where?.processed_item_id?.in ?? [];
        return Promise.resolve(
          ids.map((id) => ({
            id: `qual-${id}`,
            processed_item_id: id,
            decision: 'KEEP',
            evaluated_at: new Date('2026-12-01'),
            created_at: new Date('2026-12-01'),
          })),
        );
      }),
    },
    documentQualificationReview: {
      findMany: jest.fn().mockResolvedValue([]),
    },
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
      create: jest.fn().mockResolvedValue({ id: 'attempt-1' }),
      update: jest.fn().mockResolvedValue({}),
    },
    enrichedItem: {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockResolvedValue({
        id: 'e-1',
        project_id: 'p-1',
        hypothesis_id: 'h-1',
        processed_item_id: 'item-1',
        analysis_version: 1,
      }),
      findMany: jest
        .fn()
        .mockResolvedValue([
          { id: 'e-1', analysis_version: 1, confidence_score: 0.7 },
        ]),
    },
    enrichmentAttemptFindMany: jest.fn(),
    evidence: {
      findMany: jest.fn().mockResolvedValue([]),
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    hypothesisEvaluation: { upsert: jest.fn().mockResolvedValue({}) },
  };

  const llm: any = {
    generate: options.generate,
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
    getQcvConfig: jest.fn().mockResolvedValue({}),
  };

  const projectContext: any = {
    build: jest.fn().mockResolvedValue(context),
    serialize: jest.fn().mockReturnValue('CONTEXTE DU PROJET DE VEILLE'),
  };

  const service = new AiEnrichmentService(prisma, llm, sources, projectContext);
  return { service, prisma, llm, sources, projectContext, context };
}

describe('AiEnrichmentService — chaîne à deux étages (T-5.9)', () => {
  it('exécute ProcessedItem → ProjectContext → Prompt 1 → citations vérifiées → Prompt 2 → persistance', async () => {
    const generate = jest
      .fn()
      .mockResolvedValueOnce(JSON.stringify(factualPayload()))
      .mockResolvedValueOnce(JSON.stringify(strategicPayload()));

    const { service, prisma, llm, projectContext } = buildHarness({ generate });

    const result = await service.enrichProject('p-1');

    expect(result).toMatchObject({ total: 1, processed: 1, failed: 0 });
    // Le contexte est chargé pour le bon projet.
    expect(projectContext.build).toHaveBeenCalledWith('p-1');
    // Deux appels LLM distincts : extraction puis analyse.
    expect(generate).toHaveBeenCalledTimes(2);
    const factualPrompt = generate.mock.calls[0][0] as string;
    const strategicPrompt = generate.mock.calls[1][0] as string;
    expect(factualPrompt).toContain('analyste documentaire');
    expect(factualPrompt).toContain('MOT POUR MOT');
    expect(strategicPrompt).toContain('FAITS VÉRIFIÉS');
    expect(strategicPrompt).toContain('"F1"');
    // Le fournisseur/modèle réellement utilisé est tracé.
    expect(llm.primaryModel).toBe('mock:model');

    const savedData = prisma.enrichedItem.upsert.mock.calls[0][0].create;
    expect(savedData).toMatchObject({
      processed_item_id: 'item-1',
      project_id: 'p-1',
      hypothesis_id: 'h-1',
      collection_plan_id: 'plan-1',
      model_used: 'mock:model',
    });
    expect(savedData.prompt_version).toContain('3.0-factual');
    expect(savedData.prompt_version).toContain('3.0-strategic');
    expect(savedData.raw_response.factual.citations).toHaveLength(1);
    expect(savedData.raw_response.strategic.evidence_sufficient).toBe(true);

    // Les preuves persistées proviennent de la citation vérifiée.
    const evidenceRows = prisma.evidence.createMany.mock.calls[0][0].data;
    expect(evidenceRows).toHaveLength(1);
    expect(evidenceRows[0]).toMatchObject({
      project_id: 'p-1',
      hypothesis_id: 'h-1',
      quote: QUOTE,
      verified: true,
    });
    expect(evidenceRows[0].weight).toBeCloseTo(0.8 * 0.8);

    expect(prisma.enrichmentAttempt.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'attempt-1' },
        data: expect.objectContaining({ status: 'SUCCESS' }),
      }),
    );
  });

  it('ne persiste jamais une sortie invalide (JSON de l’étage 1)', async () => {
    const generate = jest.fn().mockResolvedValueOnce('pas du JSON exploitable');
    const { service, prisma } = buildHarness({ generate });

    const result = await service.enrichProject('p-1');

    expect(result).toMatchObject({ processed: 0, failed: 1 });
    expect(prisma.enrichedItem.upsert).not.toHaveBeenCalled();
    expect(prisma.evidence.createMany).not.toHaveBeenCalled();
    const update = prisma.enrichmentAttempt.update.mock.calls[0][0];
    expect(update.data.status).toBe('FAILED_PERMANENT');
    expect(update.data.error).toMatch(/étage 1/);
  });

  it('rejette une hypothèse client qui n’appartient pas au projet', async () => {
    const generate = jest.fn();
    const { service, prisma } = buildHarness({ generate });
    prisma.projectHypothesis.findFirst.mockResolvedValue(null);

    await expect(
      service.enrichProject('p-1', false, 'h-autre-projet'),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.processedItem.findMany).not.toHaveBeenCalled();
    expect(prisma.aiEnrichmentJob.create).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
  });

  it('écarte une citation inventée : elle n’alimente ni Prompt 2 ni les preuves', async () => {
    const invented = factualPayload({
      citations: [
        {
          factId: 'F1',
          quote: 'citation totalement inventée absente du document',
          justification: 'fausse',
          hypothesisId: 'h-1',
          questionId: 'plan-1',
          polarity: 'SUPPORT',
        },
      ],
    });
    const generate = jest.fn().mockResolvedValueOnce(JSON.stringify(invented));
    const { service, prisma } = buildHarness({ generate });

    const result = await service.enrichProject('p-1');

    expect(result).toMatchObject({ processed: 1, failed: 0 });
    // Aucun fait vérifié ⇒ Prompt 2 n'est pas appelé : pas de conclusion inventée.
    expect(generate).toHaveBeenCalledTimes(1);
    const evidenceRows = prisma.evidence.createMany.mock.calls[0]?.[0]?.data ?? [];
    expect(evidenceRows).toHaveLength(0);
    const savedData = prisma.enrichedItem.upsert.mock.calls[0][0].create;
    expect(savedData.raw_response.factual.citations).toEqual([]);
    expect(savedData.raw_response.strategic.evidence_sufficient).toBe(false);
    expect(savedData.relevance_score).toBe(0);
    expect(savedData.confidence_score).toBeNull();
  });

  it('rejette une conclusion stratégique fondée sur un fait non vérifié', async () => {
    const generate = jest
      .fn()
      .mockResolvedValueOnce(JSON.stringify(factualPayload()))
      .mockResolvedValueOnce(JSON.stringify(strategicPayload(['F2'])));

    const { service, prisma } = buildHarness({ generate });
    const result = await service.enrichProject('p-1');

    expect(result).toMatchObject({ processed: 0, failed: 1 });
    expect(prisma.enrichedItem.upsert).not.toHaveBeenCalled();
    expect(prisma.evidence.createMany).not.toHaveBeenCalled();
    const update = prisma.enrichmentAttempt.update.mock.calls[0][0];
    expect(update.data.status).toBe('FAILED_PERMANENT');
    expect(update.data.error).toMatch(/fait sans citation vérifiée/);
  });

  it('isole deux projets : chaque job charge son propre contexte', async () => {
    const generate = jest
      .fn()
      .mockResolvedValue(JSON.stringify(factualPayload()));

    const contextA = contextFixture();
    const contextB: ProjectContext = {
      ...contextFixture(),
      projectId: 'p-2',
      identity: { ...contextFixture().identity, projectId: 'p-2', name: 'Beta' },
      questions: [],
      hypotheses: [],
      objectives: [],
      axes: [],
    };

    const harnessA = buildHarness({ generate, context: contextA });
    harnessA.projectContext.build.mockResolvedValue(contextA);
    await harnessA.service.enrichProject('p-1');

    // Contexte B ne contient ni hypothèse ni question : la sortie de l'étage 1
    // doit rester neutre (sinon les identifiants du projet A seraient rejetés).
    const neutralFactual = factualPayload({
      citations: [
        {
          factId: 'F1',
          quote: QUOTE,
          justification: 'Chiffre de croissance explicite.',
          hypothesisId: null,
          questionId: null,
          polarity: 'NEUTRAL',
        },
      ],
      relevance: {
        project: 'Croissance',
        objectiveIds: [],
        axisIds: [],
        hypothesisIds: [],
        questionIds: [],
      },
    });
    const neutralStrategic = strategicPayload();
    neutralStrategic.analysis.objectiveIds = [];
    neutralStrategic.analysis.hypothesisIds = [];
    neutralStrategic.analysis.questionIds = [];
    neutralStrategic.opportunities[0].hypothesisIds = [];
    neutralStrategic.recommendations[0].hypothesisIds = [];
    neutralStrategic.hypothesis_impact = 'NEEDS_MORE_RESEARCH';

    generate
      .mockResolvedValueOnce(JSON.stringify(neutralFactual))
      .mockResolvedValueOnce(JSON.stringify(neutralStrategic));

    const harnessB = buildHarness({ generate, context: contextB });
    harnessB.projectContext.build.mockResolvedValue(contextB);
    harnessB.prisma.processedItem.findMany.mockResolvedValue([
      {
        id: 'item-2',
        project_id: 'p-2',
        collection_plan_id: null,
        raw_item: { collection_plan_id: null },
        title: 'Autre',
        content_clean: DOC,
        content_excerpt: '',
        source_name: null,
        source_url: null,
        article_url: null,
        published_at: null,
        processed_at: null,
      },
    ]);
    const resultB = await harnessB.service.enrichProject('p-2');

    expect(resultB).toMatchObject({ processed: 1, failed: 0 });
    expect(harnessA.projectContext.build).toHaveBeenCalledWith('p-1');
    expect(harnessB.projectContext.build).toHaveBeenCalledWith('p-2');
    const savedB = harnessB.prisma.enrichedItem.upsert.mock.calls[0][0].create;
    expect(savedB.project_id).toBe('p-2');
    // Aucune hypothèse dans le contexte B : rien n'est inventé.
    expect(savedB.hypothesis_id).toBeNull();
    // Les identifiants du projet A ne fuitent jamais dans le projet B.
    expect(JSON.stringify(savedB.raw_response.factual)).not.toContain('h-1');
    expect(JSON.stringify(savedB.raw_response.factual)).not.toContain('plan-1');
  });
});
