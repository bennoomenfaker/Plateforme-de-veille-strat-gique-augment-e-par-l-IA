import { InsightGeneratorService } from './insight-generator.service';

function buildHarness() {
  const store: any[] = [];
  const prisma: any = {
    insight: {
      findMany: jest.fn().mockImplementation(({ where }: any) =>
        Promise.resolve(
          store
            .filter((i) => i.project_id === where.project_id)
            .map(({ type, title, description }) => ({ type, title, description })),
        ),
      ),
      createMany: jest.fn().mockImplementation(({ data }: any) => {
        for (const row of data) store.push(row);
        return Promise.resolve({ count: data.length });
      }),
    },
  };
  const trendDetection: any = {
    detectTrends: jest.fn().mockResolvedValue({
      trendingUp: [
        {
          name: 'Hydrogène',
          type: 'TOPIC',
          variationPercent: 50,
          currentFreq: 10,
          sourceCount: 2,
        },
      ],
      trendingDown: [],
      emerging: [],
    }),
  };
  const weakSignal: any = { detectWeakSignals: jest.fn().mockResolvedValue([]) };
  const anomalyDetection: any = { detectAnomalies: jest.fn().mockResolvedValue([]) };
  const hypothesisInsight: any = {
    analyzeHypotheses: jest.fn().mockResolvedValue([]),
  };

  const service = new InsightGeneratorService(
    prisma,
    trendDetection,
    weakSignal,
    anomalyDetection,
    hypothesisInsight,
  );
  return { service, prisma, store };
}

describe('InsightGeneratorService — P0.3 déduplication des insights', () => {
  it('une relance identique ne crée aucun doublon', async () => {
    const { service, prisma, store } = buildHarness();

    await service.generateAll('p-1');
    const firstCount = store.length;
    expect(firstCount).toBeGreaterThan(0);
    expect(prisma.insight.createMany).toHaveBeenCalledTimes(1);

    const returned = await service.generateAll('p-1');

    // Aucune nouvelle écriture, le stock reste identique.
    expect(prisma.insight.createMany).toHaveBeenCalledTimes(1);
    expect(store.length).toBe(firstCount);
    expect(returned).toBeGreaterThan(0);
  });

  it('préserve les insights historiques et ne recrée pas un insight masqué', async () => {
    const { service, store } = buildHarness();
    store.push({
      project_id: 'p-1',
      type: 'TREND',
      title: 'Hausse du sujet « Hydrogène »',
      description:
        'Le sujet "Hydrogène" augmente de 50% (10 occurrences, 2 sources).',
      is_dismissed: true,
    });

    await service.generateAll('p-1');

    // L'entrée historique (même clé métier) n'est pas dupliquée.
    expect(store).toHaveLength(1);
    expect(store[0].is_dismissed).toBe(true);
  });

  it('isole les déduplications par projet', async () => {
    const { service, store } = buildHarness();

    await service.generateAll('p-1');
    const afterP1 = store.length;
    await service.generateAll('p-2');

    // Le même insight peut exister dans un autre projet.
    expect(store.length).toBe(afterP1 * 2);
    expect(store.filter((i) => i.project_id === 'p-1')).toHaveLength(afterP1);
    expect(store.filter((i) => i.project_id === 'p-2')).toHaveLength(afterP1);
  });
});
