import { AnalysisMetricsService } from './analysis-metrics.service';
import { craapGlobalScore, CRAAP_MIN } from '../common/craap-weight';

const evaluation = (id: string, score: number) => ({
  processed_item_id: id,
  ...Object.fromEntries(
    ['currency', 'relevance', 'authority', 'accuracy', 'purpose'].flatMap(
      (d) => [
        [`${d}_status`, 'KNOWN'],
        [`${d}_score`, score],
        [`${d}_rationale`, 'motif'],
      ],
    ),
  ),
});

describe('CRAAP : échelle 0 à 2', () => {
  it('un document parfait n’est jamais sous le seuil', () => {
    expect(craapGlobalScore(evaluation('a', 2))).toBeGreaterThanOrEqual(
      CRAAP_MIN,
    );
  });

  it('résume la dernière évaluation de chaque document avec ses motifs', async () => {
    const prisma: any = {
      craapEvaluation: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            evaluation('a', 2),
            evaluation('a', 0),
            evaluation('b', 0),
          ]),
      },
    };
    const summary = await new AnalysisMetricsService(
      prisma,
      {} as any,
    ).craapSummary('p');
    expect(summary).toMatchObject({ evaluated: 2, belowThreshold: 1, mean: 1 });
    expect(summary.documents[0].dimensions[0].rationale).toBe('motif');
  });
});
