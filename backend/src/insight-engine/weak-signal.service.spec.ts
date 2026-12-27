import { WeakSignalService } from './weak-signal.service';

function buildHarness(params: {
  enrichedItems?: any[];
  processedItems?: any[];
  existingSignals?: any[];
}) {
  const prisma: any = {
    enrichedItem: {
      findMany: jest.fn().mockResolvedValue(params.enrichedItems ?? []),
    },
    processedItem: {
      findMany: jest.fn().mockResolvedValue(params.processedItems ?? []),
    },
    weakSignal: {
      findMany: jest.fn().mockResolvedValue(params.existingSignals ?? []),
      create: jest.fn().mockImplementation(({ data }: any) =>
        Promise.resolve({ id: `new-${data.entity_name}`, ...data }),
      ),
      update: jest.fn().mockResolvedValue({}),
      createMany: jest.fn(),
      deleteMany: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    weakSignalDocument: { upsert: jest.fn().mockResolvedValue({}) },
  };
  return { service: new WeakSignalService(prisma), prisma };
}

describe('WeakSignalService — P0.2 historique et typage', () => {
  it('conserve les anciennes observations et ne supprime rien', async () => {
    const now = new Date();
    const recent = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);
    const oldSignal = {
      id: 'old-1',
      project_id: 'p-1',
      entity_name: 'Ancien sujet',
      entity_type: 'TOPIC',
      score: 0.4,
      first_seen_at: new Date(now.getTime() - 80 * 24 * 60 * 60 * 1000),
      created_at: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000),
    };

    const { service, prisma } = buildHarness({
      enrichedItems: [
        {
          processed_item_id: 'item-1',
          project_id: 'p-1',
          topics: ['Hydrogène'],
          entities: ['Société X'],
          enriched_at: recent,
        },
      ],
      processedItems: [{ id: 'item-1', source_name: 'Source A' }],
      existingSignals: [oldSignal],
    });

    await service.detectWeakSignals('p-1');

    expect(prisma.weakSignal.deleteMany).not.toHaveBeenCalled();
    expect(prisma.weakSignal.createMany).not.toHaveBeenCalled();
    // L'ancien signal n'est ni supprimé ni écrasé.
    expect(prisma.weakSignal.update).not.toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'old-1' } }),
    );
    // Les nouveaux candidats sont créés.
    const names = prisma.weakSignal.create.mock.calls.map(
      (c: any) => c[0].data.entity_name,
    );
    expect(names).toEqual(expect.arrayContaining(['Hydrogène', 'Société X']));
  });

  it('attribue le vrai entityType et des identifiants d’éléments réels', async () => {
    const recent = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    const { service } = buildHarness({
      enrichedItems: [
        {
          processed_item_id: 'item-A',
          project_id: 'p-1',
          topics: ['Hydrogène'],
          entities: ['Société X'],
          enriched_at: recent,
        },
        {
          processed_item_id: 'item-B',
          project_id: 'p-1',
          topics: ['Hydrogène'],
          entities: [],
          enriched_at: recent,
        },
      ],
      processedItems: [
        { id: 'item-A', source_name: 'Source A' },
        { id: 'item-B', source_name: 'Source B' },
      ],
    });

    const candidates = await service.detectWeakSignals('p-1');
    const topic = candidates.find((c) => c.name === 'Hydrogène');
    const entity = candidates.find((c) => c.name === 'Société X');

    expect(topic?.entityType).toBe('TOPIC');
    expect(entity?.entityType).toBe('ENTITY');
    // Deux documents réels distincts, pas des timestamps ISO.
    expect(topic?.mentionCount).toBe(2);
    expect(entity?.mentionCount).toBe(1);
  });

  it('relancer la détection met à jour le signal existant au lieu de le dupliquer', async () => {
    const recent = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    const existing = {
      id: 'sig-1',
      project_id: 'p-1',
      entity_name: 'Hydrogène',
      entity_type: 'TOPIC',
      score: 0.3,
      first_seen_at: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000),
      created_at: new Date(),
    };

    const { service, prisma } = buildHarness({
      enrichedItems: [
        {
          processed_item_id: 'item-1',
          project_id: 'p-1',
          topics: ['Hydrogène'],
          entities: [],
          enriched_at: recent,
        },
      ],
      processedItems: [{ id: 'item-1', source_name: 'Source A' }],
      existingSignals: [existing],
    });

    await service.detectWeakSignals('p-1');

    expect(prisma.weakSignal.create).not.toHaveBeenCalled();
    expect(prisma.weakSignal.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'sig-1' } }),
    );
    const updateData = prisma.weakSignal.update.mock.calls[0][0].data;
    expect(updateData.entity_type).toBe('TOPIC');
    // La première observation historique est conservée.
    expect(updateData.first_seen_at).toEqual(existing.first_seen_at);
  });
});

describe('WeakSignalService — Mission 1 Lot 1 : normalisation temporelle', () => {
  const NOW = new Date('2026-12-27T12:00:00.000Z');
  const DAY = 24 * 60 * 60 * 1000;
  const at = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * DAY);

  function items(topic: string, recentCount: number, previousCount: number, previousDaysAgo: (i: number) => number) {
    const enriched: any[] = [];
    const processed: any[] = [];
    for (let i = 0; i < recentCount; i++) {
      enriched.push({ processed_item_id: `r-${i}`, project_id: 'p-1', topics: [topic], entities: [], enriched_at: at(1 + (i % 13)) });
      processed.push({ id: `r-${i}`, source_name: `Source ${i % 3}` });
    }
    for (let i = 0; i < previousCount; i++) {
      enriched.push({ processed_item_id: `p-${i}`, project_id: 'p-1', topics: [topic], entities: [], enriched_at: at(previousDaysAgo(i)) });
      processed.push({ id: `p-${i}`, source_name: `Source ${i % 3}` });
    }
    return { enriched, processed };
  }

  it('Test A — croissance réelle : 30 mentions (14 j précédents) → 40 mentions (14 j récents)', async () => {
    const { enriched, processed } = items('Sujet A', 40, 30, (i) => 15 + (i % 13));
    const { service } = buildHarness({ enrichedItems: enriched, processedItems: processed });
    const candidates = await service.detectWeakSignals('p-1', { now: NOW });
    const c = candidates.find((x) => x.name === 'Sujet A');
    expect(c).toBeDefined();
    expect(c!.currentCount).toBe(40);
    expect(c!.previousCount).toBe(30);
    // Lot 2 : le corpus ne contient que ce sujet, sa part reste donc 100 %.
    expect(c!.growthRate).toBe(0);
    expect(c!.temporal.growthRatePercent).toBeCloseTo(33.33, 2);
    expect(c!.temporal.currentFrequencyPerDay).toBeCloseTo(40 / 14, 4);
    expect(c!.temporal.previousFrequencyPerDay).toBeCloseTo(30 / 14, 4);
    expect(c!.temporal.referenceZero).toBe(false);
  });

  it('Test B — faux recul dû aux fenêtres : 30 mentions/46 j → 20 mentions/14 j = hausse de fréquence', async () => {
    // Référence explicite de 46 jours : la fréquence passe de 0,652/j à 1,429/j (+119 %),
    // alors que la comparaison brute des volumes conclurait à tort à une baisse.
    const { enriched, processed } = items('Sujet B', 20, 30, (i) => 15 + (i % 45));
    const { service } = buildHarness({ enrichedItems: enriched, processedItems: processed });
    const candidates = await service.detectWeakSignals('p-1', { now: NOW, referenceDays: 46 });
    const c = candidates.find((x) => x.name === 'Sujet B');
    expect(c).toBeDefined();
    expect(c!.currentCount).toBe(20);
    expect(c!.previousCount).toBe(30);
    expect(c!.temporal.previousFrequencyPerDay).toBeCloseTo(30 / 46, 4);
    expect(c!.temporal.currentFrequencyPerDay).toBeCloseTo(20 / 14, 4);
    expect(c!.growthRate).toBe(0);
    expect(c!.temporal.growthRatePercent).toBeCloseTo(119.05, 1);
    expect(c!.temporal.absoluteVariationPerDay).toBeGreaterThan(0);
  });

  it('Test C — nouvelle apparition : référence à zéro, aucun taux infini, croissance non inventée', async () => {
    const { enriched, processed } = items('Sujet C', 12, 0, () => 20);
    const { service } = buildHarness({ enrichedItems: enriched, processedItems: processed });
    const candidates = await service.detectWeakSignals('p-1', { now: NOW });
    const c = candidates.find((x) => x.name === 'Sujet C');
    expect(c).toBeDefined();
    expect(c!.previousCount).toBe(0);
    expect(c!.growthRate).toBeNull();
    expect(c!.temporal.growthRatePercent).toBeNull();
    expect(c!.temporal.referenceZero).toBe(true);
    expect(c!.subScores.growth).toBe(0);
    expect(Number.isFinite(c!.score)).toBe(true);
    expect(c!.temporal.dataLimitations.join(' ')).toMatch(/nouvelle apparition/i);
  });
});

describe('WeakSignalService — Mission 1 Lot 2 : date de référence tracée', () => {
  const NOW = new Date('2026-12-27T12:00:00.000Z');
  const DAY = 24 * 60 * 60 * 1000;
  const at = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * DAY);

  it('préfère published_at à enriched_at et identifie le repli', async () => {
    const enrichedItems = [
      // Publié il y a 3 j, enrichi il y a 40 j : compté en fenêtre récente.
      { processed_item_id: 'd1', project_id: 'p-1', topics: ['Dates'], entities: [], enriched_at: at(40) },
      // Sans published_at : repli enriched_at (il y a 2 j), explicitement compté.
      { processed_item_id: 'd2', project_id: 'p-1', topics: ['Dates'], entities: [], enriched_at: at(2) },
      // Publié il y a 20 j (référence), enrichi il y a 1 j : compté en référence.
      { processed_item_id: 'd3', project_id: 'p-1', topics: ['Dates'], entities: [], enriched_at: at(1) },
    ];
    const processedItems = [
      { id: 'd1', source_name: 'S1', article_url: 'https://d1.example/a', published_at: at(3) },
      { id: 'd2', source_name: 'S2', article_url: 'https://d2.example/a', published_at: null },
      { id: 'd3', source_name: 'S3', article_url: 'https://d3.example/a', published_at: at(20) },
    ];
    const { service } = buildHarness({ enrichedItems, processedItems });
    const candidates = await service.detectWeakSignals('p-1', { now: NOW });
    const c = candidates.find((x) => x.name === 'Dates');
    expect(c).toBeDefined();
    expect(c!.currentCount).toBe(2);
    expect(c!.previousCount).toBe(1);
    expect(c!.dateProvenance.publishedAtCount).toBe(2);
    expect(c!.dateProvenance.fallbackCount).toBe(1);
    expect(c!.dateProvenance.basis).toBe('published_at');
    expect(c!.temporal.dataLimitations.join(' ')).toMatch(/date d'enrichissement/);
  });

  it('un document ancien publié hors fenêtre ne crée pas de fausse nouveauté récente', async () => {
    const enrichedItems = [
      { processed_item_id: 'old-1', project_id: 'p-1', topics: ['Ancien'], entities: [], enriched_at: at(1) },
    ];
    const processedItems = [
      // Publié il y a 80 j mais enrichi hier : ne doit pas compter en fenêtre récente.
      { id: 'old-1', source_name: 'S1', published_at: at(80) },
    ];
    // Documents réellement récents et distincts pour franchir le seuil
    // historique de sélection sans modifier les pondérations.
    for (let i = 0; i < 10; i++) {
      enrichedItems.push({ processed_item_id: `new-${i}`, project_id: 'p-1', topics: ['Ancien'], entities: [], enriched_at: at(1 + (i % 5)) });
      processedItems.push({
        id: `new-${i}`,
        source_name: `S${(i % 3) + 1}`,
        published_at: at(1 + (i % 5)),
        article_url: `https://s${(i % 3) + 1}.example/ancien-${i}`,
        title: `Article récent distinct ${i}`,
        content_excerpt: `Contenu récent distinct ${i}.`,
      } as any);
    }
    const { service } = buildHarness({ enrichedItems, processedItems });
    const candidates = await service.detectWeakSignals('p-1', { now: NOW });
    const c = candidates.find((x) => x.name === 'Ancien');
    // Seul new-1 est récent ; la nouveauté est calculée depuis la vraie
    // première publication (80 j), pas depuis l'enrichissement d'hier.
    expect(c).toBeDefined();
    expect(c!.currentCount).toBe(10);
    expect(c!.firstSeenDays).toBeGreaterThanOrEqual(80);
    expect(c!.subScores.novelty).toBeLessThan(0.2);
  });

  it('ignore une published_at invalide ou future lointaine (repli tracé)', async () => {
    const enrichedItems = [
      { processed_item_id: 'f1', project_id: 'p-1', topics: ['Futur'], entities: [], enriched_at: at(2) },
    ];
    const processedItems = [
      { id: 'f1', source_name: 'S1', published_at: at(-30) },
    ];
    const { service } = buildHarness({ enrichedItems, processedItems });
    const candidates = await service.detectWeakSignals('p-1', { now: NOW });
    const c = candidates.find((x) => x.name === 'Futur');
    expect(c).toBeDefined();
    expect(c!.currentCount).toBe(1);
    expect(c!.dateProvenance.fallbackCount).toBe(1);
    expect(c!.dateProvenance.basis).toBe('enriched_at');
  });
});

describe('WeakSignalService — Mission 1 Lot 3 : indépendance des sources', () => {
  const NOW = new Date('2026-12-27T12:00:00.000Z');
  const DAY = 24 * 60 * 60 * 1000;
  const at = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * DAY);

  it('Test D — trois sites publient le même communiqué : une seule corroboration', async () => {
    const title = 'Communiqué officiel sur le sujet';
    const excerpt = 'Texte intégral du communiqué repris à l’identique par trois sites.';
    const enrichedItems = [1, 2, 3].map((i) => ({
      processed_item_id: `synd-${i}`,
      project_id: 'p-1',
      topics: ['Syndiqué'],
      entities: [],
      enriched_at: at(i),
    }));
    const processedItems = [1, 2, 3].map((i) => ({
      id: `synd-${i}`,
      source_name: `Site ${i}`,
      published_at: at(i),
      article_url: `https://site${i}.example/news/communique`,
      title,
      content_excerpt: excerpt,
    }));
    // Documents originaux distincts pour franchir le seuil historique.
    for (let i = 0; i < 8; i++) {
      enrichedItems.push({ processed_item_id: `orig-${i}`, project_id: 'p-1', topics: ['Syndiqué'], entities: [], enriched_at: at(2 + (i % 4)) });
      processedItems.push({ id: `orig-${i}`, source_name: `Org ${i % 2}`, published_at: at(2 + (i % 4)), article_url: `https://org${i % 2}.example/a${i}`, title: `Article original ${i}`, content_excerpt: `Contenu original distinct numéro ${i}.` } as any);
    }
    const { service } = buildHarness({ enrichedItems, processedItems });
    const candidates = await service.detectWeakSignals('p-1', { now: NOW });
    const c = candidates.find((x) => x.name === 'Syndiqué');
    expect(c).toBeDefined();
    // 11 documents récents, mais les 3 reprises forment 1 seul cluster.
    expect(c!.currentCount).toBe(11);
    expect(c!.sourceIndependence.duplicateGroups).toBe(1);
    expect(c!.sourceIndependence.duplicatedDocuments).toBe(2);
    expect(c!.sourceIndependence.contentClusters).toBe(9);
    expect(c!.sourceIndependence.distinctDomains).toBeGreaterThanOrEqual(5);
    expect(c!.temporal.dataLimitations.join(' ')).toMatch(/reprises du même contenu/);
  });

  it('Test E — publications originales distinctes : corroborations reconnues', async () => {
    const enrichedItems: any[] = [];
    const processedItems: any[] = [];
    for (let i = 0; i < 10; i++) {
      enrichedItems.push({ processed_item_id: `e-${i}`, project_id: 'p-1', topics: ['Indépendant'], entities: [], enriched_at: at(1 + (i % 6)) });
      processedItems.push({
        id: `e-${i}`,
        source_name: `Source ${i % 4}`,
        published_at: at(1 + (i % 6)),
        article_url: `https://media${i % 4}.example/article-${i}`,
        title: `Enquête originale ${i}`,
        content_excerpt: `Reportage distinct avec angles et citations propres ${i}.`,
      });
    }
    const { service } = buildHarness({ enrichedItems, processedItems });
    const candidates = await service.detectWeakSignals('p-1', { now: NOW });
    const c = candidates.find((x) => x.name === 'Indépendant');
    expect(c).toBeDefined();
    expect(c!.sourceIndependence.duplicateGroups).toBe(0);
    expect(c!.sourceIndependence.duplicatedDocuments).toBe(0);
    expect(c!.sourceIndependence.contentClusters).toBe(10);
    expect(c!.sourceIndependence.level).toBe('CONFIRMED');
    expect(c!.sourceIndependence.distinctDomains).toBe(4);
  });

  it('provenance inconnue : niveau UNKNOWN explicite, jamais confirmé par défaut', async () => {
    const enrichedItems: any[] = [];
    const processedItems: any[] = [];
    for (let i = 0; i < 10; i++) {
      enrichedItems.push({ processed_item_id: `u-${i}`, project_id: 'p-1', topics: ['Inconnu'], entities: [], enriched_at: at(1 + (i % 6)) });
      processedItems.push({ id: `u-${i}`, source_name: `Source ${i % 3}`, published_at: at(1 + (i % 6)), article_url: null, source_url: null, title: null, content_excerpt: null });
    }
    const { service } = buildHarness({ enrichedItems, processedItems });
    const candidates = await service.detectWeakSignals('p-1', { now: NOW });
    const c = candidates.find((x) => x.name === 'Inconnu');
    expect(c).toBeDefined();
    expect(c!.sourceIndependence.level).toBe('UNKNOWN');
    expect(c!.temporal.dataLimitations.join(' ')).toMatch(/Indépendance des sources inconnue/);
  });
});

describe('WeakSignalService — Mission 1 Lot 4 : états, persistance, limites', () => {
  const NOW = new Date('2026-12-27T12:00:00.000Z');
  const DAY = 24 * 60 * 60 * 1000;
  const at = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * DAY);

  it('Test F — événement ponctuel concentré : jamais qualifié de tendance', async () => {
    const enrichedItems: any[] = [];
    const processedItems: any[] = [];
    // 12 mentions sur 1 seul jour récent, aucune en référence.
    for (let i = 0; i < 12; i++) {
      enrichedItems.push({ processed_item_id: `f-${i}`, project_id: 'p-1', topics: ['Ponctuel'], entities: [], enriched_at: at(1) });
      processedItems.push({ id: `f-${i}`, source_name: `S${i % 4}`, published_at: at(1) });
    }
    const { service } = buildHarness({ enrichedItems, processedItems });
    const candidates = await service.detectWeakSignals('p-1', { now: NOW });
    const c = candidates.find((x) => x.name === 'Ponctuel');
    expect(c).toBeDefined();
    expect(c!.lifecycle.activeDaysCurrent).toBe(1);
    expect(c!.lifecycle.state).not.toBe('PERSISTENT_TREND');
    expect(c!.lifecycle.state).toBe('ONE_OFF_EVENT');
    expect(c!.temporal.dataLimitations.join(' ')).toMatch(/ponctuel/i);
  });

  it('tendance persistante : récurrence en référence + présence multi-semaines', async () => {
    const enrichedItems: any[] = [];
    const processedItems: any[] = [];
    for (let i = 0; i < 14; i++) {
      enrichedItems.push({ processed_item_id: `pr-${i}`, project_id: 'p-1', topics: ['Persistant'], entities: [], enriched_at: at(1 + (i % 13)) });
      processedItems.push({ id: `pr-${i}`, source_name: `S${i % 3}`, published_at: at(1 + (i % 13)) });
    }
    for (let i = 0; i < 10; i++) {
      enrichedItems.push({ processed_item_id: `pp-${i}`, project_id: 'p-1', topics: ['Persistant'], entities: [], enriched_at: at(15 + (i % 13)) });
      processedItems.push({ id: `pp-${i}`, source_name: `S${i % 3}`, published_at: at(15 + (i % 13)) });
    }
    const { service } = buildHarness({ enrichedItems, processedItems });
    const candidates = await service.detectWeakSignals('p-1', { now: NOW });
    const c = candidates.find((x) => x.name === 'Persistant');
    expect(c).toBeDefined();
    expect(c!.lifecycle.state).toBe('PERSISTENT_TREND');
    expect(c!.lifecycle.recurrencePrevious).toBe(true);
    expect(c!.lifecycle.activeWeeksCurrent).toBeGreaterThanOrEqual(2);
  });

  it('Test G — données insuffisantes : limites explicites, aucun état inventé', async () => {
    const enrichedItems: any[] = [];
    const processedItems: any[] = [];
    for (let i = 0; i < 6; i++) {
      enrichedItems.push({ processed_item_id: `g-${i}`, project_id: 'p-1', topics: ['Limité'], entities: [], enriched_at: at(1 + (i % 4)) });
      processedItems.push({ id: `g-${i}`, source_name: null, published_at: null, article_url: null, source_url: null, title: null, content_excerpt: null });
    }
    const { service } = buildHarness({ enrichedItems, processedItems });
    const candidates = await service.detectWeakSignals('p-1', { now: NOW });
    const c = candidates.find((x) => x.name === 'Limité');
    expect(c).toBeDefined();
    const limits = c!.temporal.dataLimitations.join(' ');
    expect(limits).toMatch(/date d'enrichissement/);
    expect(limits).toMatch(/Indépendance des sources inconnue/);
    expect(limits).toMatch(/Corpus récent faible|période de référence/);
    expect(c!.sourceIndependence.level).toBe('UNKNOWN');
    expect(c!.dateProvenance.basis).toBe('enriched_at');
  });

  it('hypothèse liée uniquement depuis EnrichedItem.hypothesis_id réel', async () => {
    const enrichedItems: any[] = [];
    const processedItems: any[] = [];
    for (let i = 0; i < 10; i++) {
      enrichedItems.push({
        processed_item_id: `h-${i}`,
        project_id: 'p-1',
        hypothesis_id: i < 4 ? 'hyp-real-1' : null,
        topics: ['Lié'],
        entities: [],
        enriched_at: at(1 + (i % 6)),
      });
      processedItems.push({ id: `h-${i}`, source_name: `S${i % 3}`, published_at: at(1 + (i % 6)) });
    }
    const { service } = buildHarness({ enrichedItems, processedItems });
    const candidates = await service.detectWeakSignals('p-1', { now: NOW });
    const c = candidates.find((x) => x.name === 'Lié');
    expect(c).toBeDefined();
    expect(c!.hypothesisIds).toEqual(['hyp-real-1']);
  });
});

describe('WeakSignalService — Mission 1 Lot 5 : validation humaine', () => {
  function reviewHarness(existing: any = { id: 'sig-1', review_status: 'PROPOSED' }) {
    const prisma: any = {
      weakSignal: {
        findFirst: jest.fn().mockResolvedValue(existing),
        update: jest.fn().mockImplementation(({ data }: any) =>
          Promise.resolve({ id: 'sig-1', ...data }),
        ),
      },
    };
    return { service: new WeakSignalService(prisma), prisma };
  }

  it('accepte les statuts fermés et persiste la note de l’analyste', async () => {
    const { service, prisma } = reviewHarness();
    await expect(
      service.updateReviewStatus('p-1', 'sig-1', 'WATCHING', 'Collecte supplémentaire requise'),
    ).resolves.toMatchObject({ review_status: 'WATCHING' });
    expect(prisma.weakSignal.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          review_status: 'WATCHING',
          review_note: 'Collecte supplémentaire requise',
        }),
      }),
    );
  });

  it('refuse un statut inconnu et un rejet sans justification', async () => {
    const { service, prisma } = reviewHarness();
    await expect(
      service.updateReviewStatus('p-1', 'sig-1', 'INVENTED'),
    ).rejects.toThrow(/status doit être/);
    await expect(
      service.updateReviewStatus('p-1', 'sig-1', 'REJECTED'),
    ).rejects.toThrow(/justification est requise/);
    expect(prisma.weakSignal.update).not.toHaveBeenCalled();
  });

  it('signal introuvable pour le projet : NotFound, aucune écriture', async () => {
    const { service, prisma } = reviewHarness(null);
    await expect(
      service.updateReviewStatus('p-1', 'missing', 'VALIDATED'),
    ).rejects.toThrow(/introuvable/);
    expect(prisma.weakSignal.update).not.toHaveBeenCalled();
  });
});

describe('WeakSignalService — Lot correctif A : indépendance dans le scoring', () => {
  const NOW = new Date('2026-12-27T12:00:00.000Z');
  const DAY = 24 * 60 * 60 * 1000;
  const at = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * DAY);

  it('trois reprises du même communiqué sur deux domaines : jamais CONFIRMED', async () => {
    const enrichedItems: any[] = [];
    const processedItems: any[] = [];
    const sites = ['alpha.example', 'beta.example', 'alpha.example'];
    for (let i = 0; i < 3; i++) {
      enrichedItems.push({ processed_item_id: `r-${i}`, project_id: 'p-1', topics: ['Reprise'], entities: [], enriched_at: at(1 + i) });
      processedItems.push({
        id: `r-${i}`,
        source_name: `Site ${i}`,
        published_at: at(1 + i),
        article_url: `https://${sites[i]}/communique`,
        title: 'Communiqué officiel',
        content_excerpt: 'Même texte intégral repris par tous.',
      });
    }
    for (let i = 0; i < 8; i++) {
      enrichedItems.push({ processed_item_id: `o-${i}`, project_id: 'p-1', topics: ['Reprise'], entities: [], enriched_at: at(2 + (i % 4)) });
      processedItems.push({
        id: `o-${i}`,
        source_name: `Orig ${i % 2}`,
        published_at: at(2 + (i % 4)),
        article_url: `https://orig${i % 2}.example/a${i}`,
        title: `Original ${i}`,
        content_excerpt: `Angle propre ${i}.`,
      });
    }
    const { service } = buildHarness({ enrichedItems, processedItems });
    const candidates = await service.detectWeakSignals('p-1', { now: NOW });
    const c = candidates.find((x) => x.name === 'Reprise');
    expect(c).toBeDefined();
    // 9 contenus distincts, mais 3 voix : orig0, orig1 et la reprise alpha/beta.
    expect(c!.sourceIndependence.contentClusters).toBe(9);
    expect(c!.sourceIndependence.independentDocuments).toBe(3);
    expect(c!.sourceIndependence.level).toBe('CONFIRMED');
    // Lot 1 : 3/5 ; l'ancien calcul (conservé) donnait 1.
    expect(c!.subScores.crossSource).toBe(0.6);
    expect(c!.legacy.crossSource).toBe(1);
  });

  it('un seul contenu repris partout : PROBABLE au plus, score de recoupement faible', async () => {
    const enrichedItems: any[] = [];
    const processedItems: any[] = [];
    for (let i = 0; i < 12; i++) {
      enrichedItems.push({ processed_item_id: `s-${i}`, project_id: 'p-1', topics: ['Unique'], entities: [], enriched_at: at(1 + (i % 10)) });
      processedItems.push({
        id: `s-${i}`,
        source_name: `Nom différent ${i}`,
        published_at: at(1 + (i % 10)),
        article_url: `https://site${i % 3}.example/meme-article`,
        title: 'Même titre',
        content_excerpt: 'Même contenu intégral.',
      });
    }
    const { service } = buildHarness({ enrichedItems, processedItems });
    const candidates = await service.detectWeakSignals('p-1', { now: NOW });
    const c = candidates.find((x) => x.name === 'Unique');
    expect(c).toBeDefined();
    expect(c!.sourceIndependence.contentClusters).toBe(1);
    expect(c!.sourceIndependence.independentDocuments).toBe(1);
    expect(c!.sourceIndependence.level).toBe('PROBABLE');
    // 12 noms de sources distincts mais 1 seule corroboration confirmée :
    // l'ancien calcul aurait donné 1,0 ; le corrigé donne 1/5 = 0,2.
    expect(c!.subScores.crossSource).toBe(0.2);
  });

  it('documents de provenance inconnue : exclus des confirmés, tracés séparément', async () => {
    const enrichedItems: any[] = [];
    const processedItems: any[] = [];
    for (let i = 0; i < 6; i++) {
      enrichedItems.push({ processed_item_id: `k-${i}`, project_id: 'p-1', topics: ['Mixte'], entities: [], enriched_at: at(1 + (i % 5)) });
      processedItems.push({
        id: `k-${i}`,
        source_name: `Connu ${i % 2}`,
        published_at: at(1 + (i % 5)),
        article_url: `https://connu${i % 2}.example/m${i}`,
        title: `Connu ${i}`,
        content_excerpt: `Texte connu ${i}.`,
      });
    }
    for (let i = 0; i < 4; i++) {
      enrichedItems.push({ processed_item_id: `u-${i}`, project_id: 'p-1', topics: ['Mixte'], entities: [], enriched_at: at(1 + (i % 3)) });
      processedItems.push({ id: `u-${i}`, source_name: `Inconnu ${i}`, published_at: at(1 + (i % 3)), article_url: null, source_url: null, title: null, content_excerpt: null });
    }
    const { service } = buildHarness({ enrichedItems, processedItems });
    const candidates = await service.detectWeakSignals('p-1', { now: NOW });
    const c = candidates.find((x) => x.name === 'Mixte');
    expect(c).toBeDefined();
    expect(c!.currentCount).toBe(10);
    expect(c!.sourceIndependence.independentDocuments).toBe(2);
    expect(c!.sourceIndependence.unknownProvenanceDocuments).toBe(4);
    expect(c!.temporal.dataLimitations.join(' ')).toMatch(/provenance inconnue/);
  });
});

describe('WeakSignalService — Lot correctif B : persistance mesurée des deux côtés', () => {
  const NOW = new Date('2026-12-27T12:00:00.000Z');
  const DAY = 24 * 60 * 60 * 1000;
  const at = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * DAY);

  function build(topic: string, recentDays: number[], previousDays: number[]) {
    const enrichedItems: any[] = [];
    const processedItems: any[] = [];
    recentDays.forEach((d, i) => {
      enrichedItems.push({ processed_item_id: `r-${i}`, project_id: 'p-1', topics: [topic], entities: [], enriched_at: at(d) });
      processedItems.push({ id: `r-${i}`, source_name: `S${i % 3}`, published_at: at(d), article_url: `https://s${i % 3}.example/r${i}`, title: `Récent ${i}`, content_excerpt: `Texte récent ${i}.` });
    });
    previousDays.forEach((d, i) => {
      enrichedItems.push({ processed_item_id: `p-${i}`, project_id: 'p-1', topics: [topic], entities: [], enriched_at: at(d) });
      processedItems.push({ id: `p-${i}`, source_name: `S${i % 3}`, published_at: at(d), article_url: `https://s${i % 3}.example/p${i}`, title: `Référence ${i}`, content_excerpt: `Texte référence ${i}.` });
    });
    return buildHarness({ enrichedItems, processedItems });
  }

  it('une seule mention ancienne + deux semaines récentes : pas une tendance persistante', async () => {
    // Référence: 1 mention il y a 20 j. Récent: mentions sur 2 semaines.
    const { service } = build('B1', [1, 3, 8, 10, 12], [20]);
    const candidates = await service.detectWeakSignals('p-1', { now: NOW });
    const c = candidates.find((x) => x.name === 'B1');
    expect(c).toBeDefined();
    expect(c!.previousCount).toBe(1);
    expect(c!.lifecycle.activeWeeksPrevious).toBe(1);
    expect(c!.lifecycle.state).not.toBe('PERSISTENT_TREND');
  });

  it('persistance réelle des deux côtés : tendance persistante', async () => {
    // Référence: 6 mentions réparties sur 2 semaines (15-27 j).
    // Récent: 10 mentions sur 2 semaines (1-13 j).
    const { service } = build(
      'B2',
      [1, 2, 4, 6, 8, 9, 11, 12, 13, 5],
      [15, 17, 20, 22, 25, 27],
    );
    const candidates = await service.detectWeakSignals('p-1', { now: NOW });
    const c = candidates.find((x) => x.name === 'B2');
    expect(c).toBeDefined();
    expect(c!.lifecycle.activeWeeksPrevious).toBeGreaterThanOrEqual(2);
    expect(c!.previousCount).toBeGreaterThanOrEqual(3);
    expect(c!.lifecycle.state).toBe('PERSISTENT_TREND');
  });

  it('deux mentions de référence sur deux semaines : encore insuffisant (< 3)', async () => {
    const { service } = build('B3', [1, 3, 8, 10, 12], [16, 26]);
    const candidates = await service.detectWeakSignals('p-1', { now: NOW });
    const c = candidates.find((x) => x.name === 'B3');
    expect(c).toBeDefined();
    expect(c!.previousCount).toBe(2);
    expect(c!.lifecycle.state).not.toBe('PERSISTENT_TREND');
  });
});

describe('WeakSignalService — Lot 1 : traçabilité documentaire', () => {
  it('lie chaque document contributeur au signal persisté', async () => {
    const recent = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    const { service, prisma } = buildHarness({
      enrichedItems: ['d1', 'd2'].map((id) => ({
        processed_item_id: id, project_id: 'p-1', topics: ['Lien'], entities: [], enriched_at: recent,
      })),
      processedItems: [{ id: 'd1', source_name: 'A' }, { id: 'd2', source_name: 'B' }],
    });
    await service.detectWeakSignals('p-1');
    const linked = prisma.weakSignalDocument.upsert.mock.calls.map((c: any) => c[0].create);
    expect(linked.map((l: any) => l.processed_item_id)).toEqual(['d1', 'd2']);
    expect(linked.every((l: any) => l.weak_signal_id === 'new-Lien' && l.window === 'CURRENT')).toBe(true);
  });
});

describe('WeakSignalService — Lot 3 : historique des décisions', () => {
  it('enregistre auteur, état précédent et nouvel état dans la même écriture', async () => {
    const { service, prisma } = buildHarness({});
    prisma.weakSignal.findFirst = jest.fn().mockResolvedValue({ id: 's', review_status: 'PROPOSED', score: 0.6 });
    await service.updateReviewStatus('p', 's', 'VALIDATED', ' ok ', 'user-1', { confidence: 'MOYENNE' });
    expect(prisma.weakSignal.update.mock.calls[0][0].data.review_history.create).toEqual({
      previous_status: 'PROPOSED', new_status: 'VALIDATED', note: 'ok', user_id: 'user-1',
      emergence_score: 0.6, confidence_level: 'MOYENNE',
    });
  });
});
