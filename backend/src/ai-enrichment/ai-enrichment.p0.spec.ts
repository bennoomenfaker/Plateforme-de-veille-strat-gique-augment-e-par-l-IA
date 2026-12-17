import { AiEnrichmentService } from './ai-enrichment.service';
import { ProjectContext } from './project-context.types';

const DOC = [
  "Le marché tunisien de l'énergie solaire progresse de 12 % sur un an selon le rapport officiel.",
  'Les opérateurs se préparent à de nouvelles règles de raccordement.',
].join(' ');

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
    objectives: [],
    axes: [],
    hypotheses: [],
    questions: [],
    keywords: [],
    availability: {
      objectives: false,
      axes: false,
      hypotheses: false,
      questions: false,
      keywords: false,
      perimeters: false,
      competitors: false,
    },
    absent: [],
  };
}

function buildHarness(
  decision: string | null | 'NONE',
  humanReview: { decision: 'APPROVED' | 'REJECTED'; qualification_id?: string } | null = null,
) {
  const qualificationRows =
    decision === 'NONE' || decision === null
      ? []
      : [
          {
            id: 'qual-1',
            processed_item_id: 'item-1',
            decision,
            evaluated_at: new Date('2026-12-01'),
            created_at: new Date('2026-12-01'),
          },
        ];
  const reviewRows = humanReview
    ? [
        {
          qualification_id: humanReview.qualification_id ?? 'qual-1',
          decision: humanReview.decision,
          created_at: new Date('2026-12-02'),
        },
      ]
    : [];

  const prisma: any = {
    projectHypothesis: { findFirst: jest.fn().mockResolvedValue({ id: 'h-1' }) },
    collectionPlan: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue({
        id: 'plan-1',
        question: 'Quelle est la pertinence ?',
        hypothesis_id: 'h-1',
        hypothesis: {
          content: 'Hypothèse H1',
          axis: {
            objective: {
              project_id: 'p-1',
              project: { perimeters: [] },
            },
          },
        },
      }),
    },
    rawItem: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'raw-1',
          collection_plan_id: 'plan-1',
          processed_item: {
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
        },
      ]),
    },
    documentQualification: {
      findMany: jest.fn().mockResolvedValue(qualificationRows),
    },
    documentQualificationReview: {
      findMany: jest.fn().mockResolvedValue(reviewRows),
    },
    processedItem: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'item-1',
          project_id: 'p-1',
          collection_plan_id: null,
          raw_item: { collection_plan_id: null },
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
    enrichedItem: {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
    },
    evidence: { findMany: jest.fn().mockResolvedValue([]), createMany: jest.fn() },
    hypothesisEvaluation: { upsert: jest.fn().mockResolvedValue({}) },
  };

  const llm: any = {
    // Sortie invalide : l'appel LLM est tracé mais aucun enrichissement n'aboutit.
    generate: jest.fn().mockResolvedValue('pas du JSON'),
    parseJsonResponse: jest.fn().mockReturnValue(null),
    primaryModel: 'mock:model',
  };
  const sources: any = { resolveForUrl: jest.fn(), getQcvConfig: jest.fn() };
  const projectContext: any = {
    build: jest.fn().mockResolvedValue(contextFixture()),
    serialize: jest.fn().mockReturnValue('CONTEXTE'),
  };

  const service = new AiEnrichmentService(prisma, llm, sources, projectContext);
  return { service, prisma, llm };
}

describe('AiEnrichmentService — P0.1 filtre de qualification', () => {
  it('KEEP : autorise l’enrichissement (LLM appelé)', async () => {
    const { service, prisma, llm } = buildHarness('KEEP');
    const result = await service.enrichProject('p-1');

    expect(prisma.documentQualification.findMany).toHaveBeenCalled();
    expect(llm.generate).toHaveBeenCalled();
    expect(prisma.aiEnrichmentJob.create).toHaveBeenCalled();
    expect(result.total).toBe(1);
    expect(result.processed + result.failed).toBe(1);
  });

  it('REVIEW non validé : enrichissement interdit', async () => {
    const { service, prisma, llm } = buildHarness('REVIEW');
    const result = await service.enrichProject('p-1');

    expect(llm.generate).not.toHaveBeenCalled();
    expect(prisma.enrichedItem.upsert).not.toHaveBeenCalled();
    expect(result).toMatchObject({ total: 0, processed: 0, skipped: 1 });
  });

  it('EXCLUDE : enrichissement interdit', async () => {
    const { service, prisma, llm } = buildHarness('EXCLUDE');
    const result = await service.enrichProject('p-1');

    expect(llm.generate).not.toHaveBeenCalled();
    expect(prisma.enrichedItem.upsert).not.toHaveBeenCalled();
    expect(result).toMatchObject({ total: 0, processed: 0, skipped: 1 });
  });

  it('qualification absente : enrichissement interdit', async () => {
    const { service, prisma, llm } = buildHarness('NONE');
    const result = await service.enrichProject('p-1');

    expect(llm.generate).not.toHaveBeenCalled();
    expect(result).toMatchObject({ total: 0, processed: 0, skipped: 1 });
  });

  it('REVIEW approuvé par un analyste : enrichissement autorisé', async () => {
    const { service, prisma, llm } = buildHarness('REVIEW', {
      decision: 'APPROVED',
    });
    const result = await service.enrichProject('p-1');

    expect(prisma.documentQualificationReview.findMany).toHaveBeenCalled();
    expect(llm.generate).toHaveBeenCalled();
    expect(result.total).toBe(1);
  });

  it('REVIEW refusé : enrichissement interdit', async () => {
    const { service, prisma, llm } = buildHarness('REVIEW', {
      decision: 'REJECTED',
    });
    const result = await service.enrichProject('p-1');

    expect(llm.generate).not.toHaveBeenCalled();
    expect(result).toMatchObject({ total: 0, processed: 0, skipped: 1 });
  });

  it('approbation liée à une ancienne qualification : bloquée', async () => {
    const { service, llm } = buildHarness('REVIEW', {
      decision: 'APPROVED',
      qualification_id: 'qual-old',
    });
    const result = await service.enrichProject('p-1');

    expect(llm.generate).not.toHaveBeenCalled();
    expect(result).toMatchObject({ total: 0, processed: 0, skipped: 1 });
  });

  it('un enrichissement déjà en cours bloque un second lancement', async () => {
    const { service, prisma } = buildHarness('KEEP');
    prisma.aiEnrichmentJob.findFirst.mockResolvedValue({ id: 'job-running' });

    await expect(service.enrichProject('p-1')).rejects.toThrow(
      /déjà en cours/i,
    );
    expect(prisma.aiEnrichmentJob.create).not.toHaveBeenCalled();
  });

  it('enrichPlan : REVIEW approuvé autorisé, REVIEW refusé bloqué', async () => {
    const approved = buildHarness('REVIEW', { decision: 'APPROVED' });
    const approvedResult = await approved.service.enrichPlan('plan-1');
    expect(approved.llm.generate).toHaveBeenCalled();
    expect(approvedResult.skipped).toBe(0);

    const rejected = buildHarness('REVIEW', { decision: 'REJECTED' });
    const rejectedResult = await rejected.service.enrichPlan('plan-1');
    expect(rejected.llm.generate).not.toHaveBeenCalled();
    expect(rejectedResult).toMatchObject({ processed: 0, skipped: 1 });
  });

  it('retryFailed respecte la décision humaine', async () => {
    const failedAttempts = (where: any) =>
      where?.status === 'FAILED_RETRYABLE'
        ? [{ processed_item_id: 'item-1', created_at: new Date('2026-12-01') }]
        : [];

    const approved = buildHarness('REVIEW', { decision: 'APPROVED' });
    approved.prisma.enrichmentAttempt.findMany.mockImplementation(({ where }: any) =>
      Promise.resolve(failedAttempts(where)),
    );
    await approved.service.retryFailed('p-1');
    expect(approved.llm.generate).toHaveBeenCalled();

    const rejected = buildHarness('REVIEW', { decision: 'REJECTED' });
    rejected.prisma.enrichmentAttempt.findMany.mockImplementation(({ where }: any) =>
      Promise.resolve(failedAttempts(where)),
    );
    const result = await rejected.service.retryFailed('p-1');
    expect(rejected.llm.generate).not.toHaveBeenCalled();
    expect(result).toMatchObject({ total: 0, processed: 0, skipped: 1 });
  });
});
