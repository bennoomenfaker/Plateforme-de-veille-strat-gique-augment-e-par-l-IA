import { ProjectContextService } from './project-context.service';

/**
 * Fixtures Prisma : on reproduit exactement la forme retournée par
 * `project.findFirst({ include: … })` — aucune donnée n'est inventée par le
 * service, il ne fait que projeter ce que la base renvoie.
 */
function projectFixture(overrides: Record<string, any> = {}) {
  return {
    id: 'p-1',
    nom: 'Projet Alpha',
    description: 'Surveillance du marché solaire tunisien.',
    problematique: 'Quels segments croissent le plus vite ?',
    monitoring_type: 'STRATEGIC',
    perimeters: [
      {
        id: 'per-1',
        name: 'Tunisie',
        type: 'COUNTRY',
        iso_code: 'TN',
        value: 'Tunisie',
      },
    ],
    qualification_keywords: [
      {
        id: 'kw-1',
        phrase: 'énergie solaire',
        group: 'PRODUCT',
        weight: 2,
        language: 'fr',
        aliases: ['photovoltaïque'],
      },
    ],
    qualification_competitors: [
      {
        id: 'comp-1',
        name: 'Société B',
        type: 'DIRECT',
        aliases: ['SB'],
      },
    ],
    objectives: [
      {
        id: 'o-1',
        content: 'Identifier les opportunités de croissance.',
        priority: 1,
        axes: [
          {
            id: 'a-1',
            name: 'Marché',
            description: 'Dynamique du marché',
            priority: 1,
            hypotheses: [
              {
                id: 'h-1',
                content: 'La demande solaire augmente.',
                priority: 1,
                statut: 'OPEN',
                collection_plans: [
                  {
                    id: 'plan-1',
                    question: 'Quelle est la croissance du segment solaire ?',
                    hypothesis_id: 'h-1',
                    priority: 1,
                    frequency: 'DAILY',
                    is_active: true,
                  },
                ],
              },
              {
                id: 'h-2',
                content: 'Les prix baissent.',
                priority: 2,
                statut: 'PARTIALLY_SUPPORTED',
                collection_plans: [],
              },
            ],
          },
          {
            id: 'a-2',
            name: 'Réglementation',
            description: null,
            priority: 2,
            hypotheses: [
              {
                id: 'h-3',
                content: 'Les règles se durcissent.',
                priority: 1,
                statut: 'OPEN',
                collection_plans: [
                  {
                    id: 'plan-2',
                    question: 'Quelles nouvelles règles sont publiées ?',
                    hypothesis_id: 'h-3',
                    priority: 1,
                    frequency: 'WEEKLY',
                    is_active: true,
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        id: 'o-2',
        content: 'Réduire le risque concurrentiel.',
        priority: 2,
        axes: [],
      },
    ],
    ...overrides,
  };
}

function serviceWith(project: any) {
  const prisma = {
    project: { findFirst: jest.fn().mockResolvedValue(project) },
  };
  const service = new ProjectContextService(prisma as any);
  return { service, prisma };
}

describe('ProjectContextService.build', () => {
  it('projette un projet complet en préservant tous les identifiants', async () => {
    const { service } = serviceWith(projectFixture());
    const context = await service.build('p-1');

    expect(context.projectId).toBe('p-1');
    expect(context.identity).toMatchObject({
      projectId: 'p-1',
      name: 'Projet Alpha',
      problematique: 'Quels segments croissent le plus vite ?',
      monitoringType: 'STRATEGIC',
    });
    expect(context.objectives.map((o) => o.id)).toEqual(['o-1', 'o-2']);
    expect(context.axes.map((a) => a.id)).toEqual(['a-1', 'a-2']);
    expect(context.hypotheses.map((h) => h.id)).toEqual(['h-1', 'h-2', 'h-3']);
    expect(context.questions.map((q) => q.id)).toEqual(['plan-1', 'plan-2']);
    expect(context.keywords).toHaveLength(1);
    expect(context.identity.perimeters[0].isoCode).toBe('TN');
    expect(context.identity.competitors[0].name).toBe('Société B');
    expect(context.absent).toEqual([]);
    expect(context.availability).toEqual({
      objectives: true,
      axes: true,
      hypotheses: true,
      questions: true,
      keywords: true,
      perimeters: true,
      competitors: true,
    });
  });

  it('signale explicitement l’absence d’hypothèses sans en inventer', async () => {
    const project = projectFixture();
    project.objectives.forEach((o: any) =>
      o.axes.forEach((a: any) => (a.hypotheses = [])),
    );
    const { service } = serviceWith(project);

    const context = await service.build('p-1');
    expect(context.hypotheses).toEqual([]);
    expect(context.questions).toEqual([]);
    expect(context.absent).toContain('hypothèses');
    expect(context.absent).toContain('questions de veille');
  });

  it('signale l’absence de questions quand les hypothèses en sont dépourvues', async () => {
    const project = projectFixture();
    project.objectives.forEach((o: any) =>
      o.axes.forEach((a: any) =>
        a.hypotheses.forEach((h: any) => (h.collection_plans = [])),
      ),
    );
    const { service } = serviceWith(project);

    const context = await service.build('p-1');
    expect(context.hypotheses).toHaveLength(3);
    expect(context.questions).toEqual([]);
    expect(context.absent).toContain('questions de veille');
    expect(context.absent).not.toContain('hypothèses');
  });

  it('signale l’absence d’axes et reste exploitable', async () => {
    const project = projectFixture();
    project.objectives = [
      { id: 'o-1', content: 'Objectif sans axe', priority: 1, axes: [] },
    ];
    const { service } = serviceWith(project);

    const context = await service.build('p-1');
    expect(context.axes).toEqual([]);
    expect(context.hypotheses).toEqual([]);
    expect(context.absent).toContain('axes de veille');
    expect(context.objectives).toHaveLength(1);
  });

  it('gère plusieurs axes et plusieurs hypothèses sans perte', async () => {
    const { service } = serviceWith(projectFixture());
    const context = await service.build('p-1');

    const axisOf = new Map(context.axes.map((a) => [a.id, a]));
    expect(axisOf.get('a-1')?.objectiveId).toBe('o-1');
    expect(axisOf.get('a-2')?.objectiveId).toBe('o-1');
    const hyp = new Map(context.hypotheses.map((h) => [h.id, h]));
    expect(hyp.get('h-1')?.axisId).toBe('a-1');
    expect(hyp.get('h-3')?.axisId).toBe('a-2');
    const q = new Map(context.questions.map((x) => [x.id, x]));
    expect(q.get('plan-1')?.hypothesisId).toBe('h-1');
    expect(q.get('plan-2')?.hypothesisId).toBe('h-3');
  });

  it('isole strictement deux projets : aucun identifiant ne fuit', async () => {
    const projectA = projectFixture();
    const projectB = projectFixture({
      id: 'p-2',
      nom: 'Projet Beta',
      description: 'Autre projet',
      perimeters: [],
      qualification_keywords: [],
      qualification_competitors: [],
      objectives: [
        {
          id: 'o-b',
          content: 'Objectif Beta',
          priority: 1,
          axes: [
            {
              id: 'a-b',
              name: 'Axe Beta',
              description: null,
              priority: 1,
              hypotheses: [
                {
                  id: 'h-b',
                  content: 'Hypothèse Beta',
                  priority: 1,
                  statut: 'OPEN',
                  collection_plans: [],
                },
              ],
            },
          ],
        },
      ],
    });

    const prisma = {
      project: {
        findFirst: jest.fn(({ where }: any) =>
          Promise.resolve(where.id === 'p-1' ? projectA : projectB),
        ),
      },
    };
    const service = new ProjectContextService(prisma as any);

    const [a, b] = await Promise.all([
      service.build('p-1'),
      service.build('p-2'),
    ]);

    expect(a.identity.name).toBe('Projet Alpha');
    expect(b.identity.name).toBe('Projet Beta');
    const aIds = [
      ...a.objectives.map((o) => o.id),
      ...a.axes.map((x) => x.id),
      ...a.hypotheses.map((h) => h.id),
      ...a.questions.map((q) => q.id),
    ];
    const bIds = [
      ...b.objectives.map((o) => o.id),
      ...b.axes.map((x) => x.id),
      ...b.hypotheses.map((h) => h.id),
      ...b.questions.map((q) => q.id),
    ];
    expect(aIds.filter((id) => bIds.includes(id))).toEqual([]);
    expect(b.absent).toContain('périmètres');
    expect(b.absent).toContain('mots-clés métier');
  });

  it('échoue proprement si le projet n’existe pas', async () => {
    const { service } = serviceWith(null);
    await expect(service.build('inconnu')).rejects.toThrow(/introuvable/i);
  });
});

describe('ProjectContextService.serialize', () => {
  it('sérialise le contexte avec les identifiants et le focus', async () => {
    const { service } = serviceWith(projectFixture());
    const context = await service.build('p-1');
    const text = service.serialize(context, {
      hypothesisId: 'h-1',
      questionId: 'plan-1',
    });

    expect(text).toContain('CONTEXTE DU PROJET DE VEILLE');
    expect(text).toContain('Projet Alpha');
    expect(text).toContain('[o-1]');
    expect(text).toContain('[a-1]');
    expect(text).toContain('[h-1] (CONCERNÉE)');
    expect(text).toContain('[plan-1] (CONCERNÉE)');
    expect(text).toContain('MOTS-CLÉS MÉTIER');
    expect(text).toContain('énergie solaire');
  });

  it('décrit explicitement les sections absentes', async () => {
    const project = projectFixture({
      description: null,
      problematique: null,
      perimeters: [],
      qualification_keywords: [],
      qualification_competitors: [],
      objectives: [],
    });
    const { service } = serviceWith(project);
    const context = await service.build('p-1');
    const text = service.serialize(context);

    expect(text).toContain('DONNÉES ABSENTES');
    expect(text).toContain('objectifs: non renseigné');
    expect(text).toContain('Aucun objectif enregistré');
    expect(text).toContain('Aucun mot-clé configuré');
    expect(text).not.toContain('undefined');
    expect(text).not.toContain('null');
  });
});
