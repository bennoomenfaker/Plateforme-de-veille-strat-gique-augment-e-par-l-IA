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
});
