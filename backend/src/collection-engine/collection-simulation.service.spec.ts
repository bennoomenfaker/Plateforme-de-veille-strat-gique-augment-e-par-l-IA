import { OrgAccessService } from '../common/org-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { CollectionSimulationService } from './collection-simulation.service';
import { CollectionFilterRules } from './filters/advanced-query';

describe('CollectionSimulationService', () => {
  const projectId = 'project-1';
  const planId = 'plan-1';

  function makeService(rawItems: unknown[] = []) {
    const projectConfig = { existing: true, collection_plan_rules: { 'other-plan': { query: 'other' } } };
    const prisma = {
      collectionPlan: {
        findUnique: jest.fn().mockResolvedValue({
          id: planId,
          sources: [{ source_type: 'RSS' }],
          hypothesis: {
            axis: {
              objective: {
                project: { id: projectId, qualification_config: projectConfig },
              },
            },
          },
        }),
      },
      project: { update: jest.fn().mockResolvedValue({}) },
      rawItem: { findMany: jest.fn().mockResolvedValue(rawItems) },
    } as unknown as PrismaService;
    const orgAccess = {
      assertProjectRead: jest.fn().mockResolvedValue(undefined),
      assertProjectWrite: jest.fn().mockResolvedValue(undefined),
    } as unknown as OrgAccessService;

    return {
      service: new CollectionSimulationService(prisma, orgAccess),
      prisma,
      orgAccess,
    };
  }

  it('persists every advanced query option without overwriting other plan rules', async () => {
    const { service, prisma } = makeService();
    const rules: CollectionFilterRules = {
      version: 3,
      name: 'Veille solaire',
      query: '("solar energy" OR photovoltaïque) AND Tunisie',
      fields: ['title', 'summary', 'content'],
      required: ['énergie'],
      alternatives: ['solar', 'photovoltaïque'],
      context: ['Tunisie', 'Maghreb'],
      contextLogic: 'AND' as const,
      priority: ['appel d’offres'],
      exactPhrases: ['énergie solaire'],
      exactPhrasesLogic: 'AND' as const,
      enabledGroups: { required: true, synonyms: false },
      synonyms: [{ canonical: 'solar', aliases: ['solaire', 'PV'] }],
      exclusions: [
        {
          term: 'emploi',
          severity: 'CONTEXTUAL' as const,
          note: 'Ne filtrer que les annonces de recrutement',
          contextTerms: ['recrutement', 'candidature'],
          unlessContext: ['rapport stratégique'],
          strictWhenContextMatched: true,
        },
      ],
      languages: ['fr', 'en', 'ar'],
      dateFrom: '2026-01-01T00:00:00.000Z',
      dateTo: '2026-12-31T23:59:59.999Z',
      documentTypes: ['article', 'report'],
      allowedDomains: ['reuters.com'],
      blockedDomains: ['spam.example'],
      authors: ['Alice Martin'],
      publishers: ['Reuters'],
      geographies: ['Tunisie'],
    };

    const saved = await service.savePlanFilterRules(planId, 'user-1', rules);
    const expectedRules = { ...rules, documentTypes: ['ARTICLE', 'REPORT'] };

    expect(saved.rules).toMatchObject(expectedRules);
    const update = (prisma.project.update as jest.Mock).mock.calls[0][0];
    expect(update.data.qualification_config).toMatchObject({
      existing: true,
      collection_plan_rules: {
        'other-plan': { query: 'other' },
        [planId]: expectedRules,
      },
    });
  });

  it('uses author, publisher and geography metadata when simulating rules', async () => {
    const { service } = makeService([
      {
        id: 'raw-1',
        title: 'Rapport sur le solaire',
        content_raw: 'Développement photovoltaïque en Tunisie.',
        article_url: 'https://reuters.com/solar',
        source_url: 'https://reuters.com/feed',
        source_name: 'Reuters',
        source_type: 'RSS',
        published_at: new Date('2026-06-01T00:00:00.000Z'),
        metadata: {
          author: 'Alice Martin',
          publisher: 'Reuters',
          geography: 'Tunisie',
          documentType: 'REPORT',
        },
      },
    ]);

    const result = await service.simulatePlanFilterRules(
      planId,
      'user-1',
      {
        authors: ['Alice Martin'],
        publishers: ['Reuters'],
        geographies: ['Tunisie'],
        documentTypes: ['REPORT'],
      },
    );

    expect(result.items[0].trace.decision).toBe('KEEP');
    expect(result.items[0].trace.rulesTriggered).not.toContain('AUTHOR_UNKNOWN');
    expect(result.items[0].trace.rulesTriggered).not.toContain('PUBLISHER_UNKNOWN');
  });

  it('auto-increments rules version, stores history snapshot, and compares two simulations', async () => {
    const { service, prisma } = makeService([
      {
        id: 'raw-1',
        title: 'IA et emploi',
        content_raw: 'Offre de recrutement pour ingénieur IA.',
        article_url: 'https://example.com/1',
        source_url: 'https://example.com/feed',
        source_name: 'Feed A',
        source_type: 'RSS',
        published_at: new Date('2026-06-01T00:00:00.000Z'),
        metadata: {},
      },
      {
        id: 'raw-2',
        title: 'IA industrielle',
        content_raw: 'Investissement stratégique en usine.',
        article_url: 'https://example.com/2',
        source_url: 'https://example.com/feed',
        source_name: 'Feed A',
        source_type: 'RSS',
        published_at: new Date('2026-06-01T00:00:00.000Z'),
        metadata: {},
      },
    ]);

    const saved = await service.savePlanFilterRules(planId, 'user-1', { query: 'IA' });
    expect(saved.rules_version).toBe(1);
    expect(saved.rules_hash).toHaveLength(16);
    const updateCall = (prisma.project.update as jest.Mock).mock.calls[0][0];
    expect(updateCall.data.qualification_config.collection_plan_rules_history[planId]).toHaveLength(1);

    const compared = await service.comparePlanSimulations(
      planId,
      'user-1',
      { query: 'IA' },
      { query: 'IA', exclusions: [{ term: 'recrutement', severity: 'STRICT' }] },
    );
    expect(compared.comparison.before_counts).toEqual({ KEEP: 2, REVIEW: 0, REJECT: 0 });
    expect(compared.comparison.after_counts).toEqual({ KEEP: 1, REVIEW: 0, REJECT: 1 });
    expect(compared.comparison.delta).toEqual({ KEEP: -1, REVIEW: 0, REJECT: 1 });
    expect(compared.comparison.changed_count).toBe(1);
    expect(compared.comparison.changes[0]).toMatchObject({
      id: 'raw-1',
      before_decision: 'KEEP',
      after_decision: 'REJECT',
    });
  });

  it('aggregates per-source filtering counts in getPlanFilterHistory when top-level filtering is absent', async () => {
    const { service, prisma } = makeService();
    (prisma as any).collectionJob = {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'job-1',
          status: 'DONE',
          trigger_type: 'MANUAL',
          started_at: new Date('2026-12-20T10:00:00Z'),
          finished_at: new Date('2026-12-20T10:01:00Z'),
          logs: {
            collected: 3,
            duplicates: 1,
            failed: 0,
            sources: [
              {
                source: 'Feed A',
                type: 'RSS',
                items: 2,
                errors: 0,
                filtering: { mode: 'advanced', rules_version: 2, total_fetched: 5, keep: 2, review: 1, reject: 2 },
              },
              {
                source: 'Feed B',
                type: 'WEB',
                items: 1,
                errors: 1,
                error_message: 'HTTP 503',
                filtering: { mode: 'advanced', rules_version: 2, total_fetched: 3, keep: 1, review: 0, reject: 2 },
              },
            ],
          },
        },
      ]),
    };

    const history = await service.getPlanFilterHistory(planId, 'user-1');
    expect(history[0].filtering).toEqual({
      mode: 'advanced',
      rules_version: 2,
      total_fetched: 8,
      keep: 3,
      review: 1,
      reject: 4,
    });
    expect(history[0].sources[1].status).toBe('FAILED');
    expect(history[0].sources[1].error_message).toBe('HTTP 503');
  });
});
