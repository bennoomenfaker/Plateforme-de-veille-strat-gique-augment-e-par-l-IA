import { AnomalyDetectionService } from './anomaly-detection.service';

describe('AnomalyDetectionService — correctifs fenêtre baseline et sentiment', () => {
  const daysAgo = (d: number) => new Date(Date.now() - d * 24 * 60 * 60 * 1000);

  it('détecte une dégradation de sentiment même lorsque la période précédente était à 0% négatif', async () => {
    const prisma: any = {
      enrichedItem: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest
          .fn()
          .mockResolvedValueOnce([{ sentiment: 'NEGATIF' }, { sentiment: 'NEGATIF' }, { sentiment: 'NEUTRE' }]) // current sentiment
          .mockResolvedValueOnce([{ sentiment: 'POSITIF' }, { sentiment: 'NEUTRE' }]), // previous sentiment (0% neg)
      },
    };
    const service = new AnomalyDetectionService(prisma);
    const anomalies = await service.detectAnomalies('proj-1');
    const shift = anomalies.find((a) => a.type === 'SENTIMENT_SHIFT');
    expect(shift).toBeDefined();
    expect(shift?.baselineValue).toBe(0);
    expect(shift?.metricValue).toBe(67);
    expect(shift?.severity).toBe('HIGH');
    // Fenêtres égales 14 j / 14 j : la référence sentiment commence à -28 j.
    const previousWhere = prisma.enrichedItem.findMany.mock.calls[1][0].where.enriched_at;
    const spanDays =
      (previousWhere.lt.getTime() - previousWhere.gte.getTime()) /
      (24 * 60 * 60 * 1000);
    expect(spanDays).toBe(14);
  });

  it('calcule la baseline de volume en jours calendaires harmonisés (Lot C)', async () => {
    const prisma: any = {
      enrichedItem: {
        count: jest
          .fn()
          .mockResolvedValueOnce(21) // current 7d calendaires -> 3/jour
          .mockResolvedValueOnce(53) // baseline 53 items sur 53 jours calendaires -> 1/jour
          .mockResolvedValueOnce(0) // today explosion
          .mockResolvedValueOnce(0), // yesterday explosion
        findMany: jest
          .fn()
          .mockResolvedValueOnce([]) // historique hebdomadaire : trop court
          .mockResolvedValueOnce([]) // current sentiment
          .mockResolvedValueOnce([]), // previous sentiment
      },
    };
    const service = new AnomalyDetectionService(prisma);
    const anomalies = await service.detectAnomalies('proj-1');
    const spike = anomalies.find((a) => a.type === 'VOLUME_SPIKE');
    expect(spike).toBeDefined();
    // (3 - 1) / 1 * 100 = 200 % : même dénominateur calendaire des deux côtés.
    expect(spike?.deviation).toBe(200);
    expect(spike?.baselineValue).toBe(7);
    // La baseline volume ne charge plus les dates : seuls les counts parlent.
    expect(prisma.enrichedItem.count.mock.calls[1][0].where.enriched_at.lt).toBeInstanceOf(Date);
  });

  it('ne lève aucune anomalie lorsqu’il n’y a aucune donnée historique', async () => {
    const prisma: any = {
      enrichedItem: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const service = new AnomalyDetectionService(prisma);
    expect(await service.detectAnomalies('proj-empty')).toEqual([]);
  });
});

describe('AnomalyDetectionService — filtre robuste', () => {
  const run = async (weekly: number[], current: number) => {
    const history = weekly.flatMap((n, age) =>
      Array.from({ length: n }, () => ({ enriched_at: new Date(Date.now() - (7 * (age + 1) + 3) * 86400000) })),
    );
    const prisma: any = {
      enrichedItem: {
        count: jest.fn().mockResolvedValueOnce(current).mockResolvedValueOnce(53).mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValueOnce(history).mockResolvedValue([]),
      },
    };
    const found = await new AnomalyDetectionService(prisma).detectAnomalies('p');
    return found.some((a) => a.type === 'VOLUME_SPIKE');
  };

  it('écarte un pic habituel pour un projet à collecte très irrégulière', async () => {
    expect(await run([2, 30, 3, 28, 4, 25, 2, 30], 21)).toBe(false);
  });

  it('conserve un pic inhabituel', async () => {
    expect(await run([6, 7, 8, 7, 6, 7, 8, 7], 40)).toBe(true);
  });
});
