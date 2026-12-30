import { TrendDetectionService } from './trend-detection.service';

const DAY = 86_400_000;
const WEEK = 7 * DAY;

function currentMondayUtc() {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date;
}

/** Pour chaque semaine complète (de la plus ancienne à la plus récente) : [sujet, corpus]. */
function build(weeks: [number, number][], enrichedIds?: Set<string>) {
  const currentMonday = currentMondayUtc();
  const docs = weeks.flatMap(([hits, total], w) => {
    const date = new Date(currentMonday.getTime() - (weeks.length - w) * WEEK + 2 * DAY);
    return Array.from({ length: total }, (_, i) => ({ id: `${w}-${i}`, date, hit: i < hits }));
  });
  const prisma: any = {
    processedItem: {
      findMany: jest.fn().mockResolvedValue(
        docs.map((doc) => ({ id: doc.id, published_at: doc.date, processed_at: doc.date })),
      ),
    },
    enrichedItem: {
      findMany: jest.fn().mockImplementation(({ where }: any) =>
        Promise.resolve(
          docs
            .filter((doc) => !enrichedIds || enrichedIds.has(doc.id))
            .map((doc) => ({
              processed_item_id: doc.id,
              topics: doc.hit ? ['Hydrogène'] : [],
              entities: [],
              enriched_at: doc.date,
            }))
            .filter((item) => where.processed_item_id.in.includes(item.processed_item_id)),
        ),
      ),
    },
  };
  return { prisma, service: new TrendDetectionService(prisma) };
}

describe('TrendDetectionService — statistiques sur semaines calendaires disjointes', () => {
  it('détecte une hausse régulière de la part du corpus, datée par publication', async () => {
    const { service, prisma } = build(Array.from({ length: 12 }, (_, i) => [i + 1, 20]));
    const result = await service.getStatisticalAnalysis('p', 'Hydrogène', 180, 'TOPIC');
    expect(result.trend.observations).toBe(12);
    expect(result.trend.direction).toBe('UP');
    expect(prisma.processedItem.findMany.mock.calls[0][0].where).toMatchObject({
      project_id: 'p',
      processing_status: 'DONE',
    });
    expect(result.points[0].date.getUTCDay()).toBe(1);
    expect(result.points[0].date.getUTCHours()).toBe(0);
  });

  it('une collecte qui grossit à part constante n’est pas une tendance', async () => {
    const { service } = build(Array.from({ length: 12 }, (_, i) => [i + 1, (i + 1) * 5]));
    const result = await service.getStatisticalAnalysis('p', 'Hydrogène', 180, 'TOPIC');
    expect(result.trend.direction).toBe('NO_MONOTONIC_TREND');
  });

  it('inclut les documents traités sans enrichissement au dénominateur', async () => {
    const weeks: [number, number][] = Array.from({ length: 6 }, () => [5, 10]);
    const { service } = build(weeks, new Set());
    const result = await service.getStatisticalAnalysis('p', 'Hydrogène', 90, 'TOPIC');
    expect(result.points).toHaveLength(6);
    expect(result.points[0].corpusDocuments).toBe(10);
    expect(result.points[0].matchingDocuments).toBe(0);
    expect(result.points[0].value).toBe(0);
  });

  it('filtre bien sur TOPIC ou ENTITY sans mélanger les listes et compare sans casse', async () => {
    const nowMonday = currentMondayUtc();
    const date = new Date(nowMonday.getTime() - 7 * DAY + DAY);
    const processed = Array.from({ length: 6 }, (_, i) => ({
      id: `p${i}`, published_at: date, processed_at: date,
    }));
    const prisma: any = {
      processedItem: { findMany: jest.fn().mockResolvedValue(processed) },
      enrichedItem: {
        findMany: jest.fn().mockResolvedValue(processed.map((item) => ({
          processed_item_id: item.id,
          topics: ['HYDROGÈNE'],
          entities: ['Hydrogène'],
        }))),
      },
    };
    const service = new TrendDetectionService(prisma);
    const topic = await service.getStatisticalAnalysis('p', 'hydrogène', 30, 'TOPIC');
    const entity = await service.getStatisticalAnalysis('p', 'hydrogène', 30, 'ENTITY');
    expect(topic.points[0].matchingDocuments).toBe(6);
    expect(entity.points[0].matchingDocuments).toBe(6);
    expect(prisma.enrichedItem.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ project_id: 'p' }),
    }));
  });

  it('ignore les semaines au corpus trop petit et signale l’historique insuffisant', async () => {
    const { service } = build([[1, 4], [1, 10], [2, 10]]);
    const result = await service.getStatisticalAnalysis('p', 'Hydrogène', Number.NaN);
    expect(result.periodDays).toBe(180);
    expect(result.points).toHaveLength(2);
    expect(result.trend.direction).toBe('INSUFFICIENT_HISTORY');
  });
});
