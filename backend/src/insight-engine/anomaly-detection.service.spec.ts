import { AnomalyDetectionService } from './anomaly-detection.service';

describe('AnomalyDetectionService — correctifs fenêtre baseline et sentiment', () => {
  const daysAgo = (d: number) => new Date(Date.now() - d * 24 * 60 * 60 * 1000);

  it('détecte une dégradation de sentiment même lorsque la période précédente était à 0% négatif', async () => {
    const prisma: any = {
      enrichedItem: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest
          .fn()
          .mockResolvedValueOnce([]) // baselineDays (volume spike)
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
  });

  it('calcule la baseline de volume uniquement sur la période précédente (lt baselineEnd)', async () => {
    const prisma: any = {
      enrichedItem: {
        count: jest
          .fn()
          .mockResolvedValueOnce(21) // current 7d -> 3/jour
          .mockResolvedValueOnce(10) // baseline 10 items sur 10 jours -> 1/jour
          .mockResolvedValueOnce(0) // today explosion
          .mockResolvedValueOnce(0), // yesterday explosion
        findMany: jest
          .fn()
          .mockResolvedValueOnce(
            Array.from({ length: 10 }, (_, i) => ({ enriched_at: daysAgo(10 + i) })),
          )
          .mockResolvedValueOnce([]) // current sentiment
          .mockResolvedValueOnce([]), // previous sentiment
      },
    };
    const service = new AnomalyDetectionService(prisma);
    const anomalies = await service.detectAnomalies('proj-1');
    const spike = anomalies.find((a) => a.type === 'VOLUME_SPIKE');
    expect(spike).toBeDefined();
    expect(spike?.deviation).toBe(200);
    // Vérifie l'exclusion explicite de la fenêtre courante
    expect(prisma.enrichedItem.findMany.mock.calls[0][0].where.enriched_at.lt).toBeInstanceOf(Date);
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
