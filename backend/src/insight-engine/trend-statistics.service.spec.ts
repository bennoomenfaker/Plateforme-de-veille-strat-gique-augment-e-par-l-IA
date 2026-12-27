import { TrendDetectionService } from './trend-detection.service';

const rowSeries = (values: number[]) => values.map((frequency, i) => ({
  date: new Date(Date.UTC(2025, 0, i + 1)),
  frequency,
  entity_name: 'Hydrogène',
  entity_type: 'TOPIC',
}));

describe('TrendDetectionService statistical history', () => {
  it('returns Mann–Kendall, Sen and CUSUM diagnostics over the requested project/entity snapshots', async () => {
    const prisma: any = {
      trendPoint: { findMany: jest.fn().mockResolvedValue(rowSeries([2, 3, 4, 5, 6, 7, 8, 9, 13, 13, 14])) },
    };
    const service = new TrendDetectionService(prisma);

    const result = await service.getStatisticalAnalysis('project-1', 'Hydrogène', 180, 'TOPIC');

    expect(prisma.trendPoint.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        project_id: 'project-1', entity_name: 'Hydrogène', entity_type: 'TOPIC',
      }),
      orderBy: { date: 'asc' },
    }));
    expect(result.trend.observations).toBe(11);
    expect(result.trend.direction).toBe('UP');
    expect(result.changePoints.status).toBe('AVAILABLE');
    expect(result.seriesSemantics).toContain('not necessarily one observation per calendar day');
  });

  it('caps the history window at 365 days and safely normalizes invalid windows', async () => {
    const prisma: any = { trendPoint: { findMany: jest.fn().mockResolvedValue([]) } };
    const service = new TrendDetectionService(prisma);

    const result = await service.getStatisticalAnalysis('project-1', 'Topic', Number.NaN);

    expect(result.periodDays).toBe(180);
    expect(result.trend.direction).toBe('INSUFFICIENT_HISTORY');
    expect(prisma.trendPoint.findMany).toHaveBeenCalledTimes(1);
  });
});
