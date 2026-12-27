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
    },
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
    expect(c!.growthRate).toBe(33);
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
    expect(c!.growthRate).toBe(119);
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
