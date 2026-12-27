import { WeakSignalService } from '../weak-signal.service';
import { robustZScore, shareGrowth } from '../../common/temporal-stats';

const NOW = new Date('2026-12-27T12:00:00Z');
const ago = (days: number) => new Date(NOW.getTime() - days * 86400000);

/** [documents du sujet, taille du corpus] pour la référence puis le récent. */
function build(previous: [number, number], current: [number, number], existing: any[] = []) {
  const docs: { id: string; topic: string; date: Date }[] = [];
  for (const [[hits, total], day, tag] of [[previous, 20, 'p'], [current, 3, 'c']] as const) {
    for (let i = 0; i < total; i++) {
      docs.push({ id: `${tag}${i}`, topic: i < hits ? 'Sujet' : 'Autre', date: ago(day) });
    }
  }
  const prisma: any = {
    enrichedItem: {
      findMany: jest.fn().mockResolvedValue(
        docs.map((d) => ({ processed_item_id: d.id, topics: [d.topic], entities: [], enriched_at: d.date })),
      ),
    },
    processedItem: {
      findMany: jest.fn().mockResolvedValue(
        docs.map((d) => ({ id: d.id, source_name: d.id, article_url: `https://${d.id}.com/a`, title: d.id })),
      ),
    },
    weakSignal: {
      findMany: jest.fn().mockResolvedValue(existing),
      create: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: data.entity_name, ...data })),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    weakSignalDocument: { upsert: jest.fn() },
  };
  return { prisma, service: new WeakSignalService(prisma) };
}
const detect = async (previous: [number, number], current: [number, number]) =>
  (await build(previous, current).service.detectWeakSignals('p', { now: NOW })).find((s) => s.name === 'Sujet')!;

describe('Lot 2 — croissance normalisée et fraîcheur', () => {
  it('une hausse due au seul volume de collecte ne crée pas de croissance', async () => {
    const signal = await detect([5, 10], [20, 40]);
    expect(signal.corpusShare.growth).toBe(0);
    expect(signal.subScores.growth).toBe(0);
    expect(signal.temporal.growthRatePercent).toBe(300);
  });

  it('une hausse de la part du corpus est mesurée', async () => {
    const signal = await detect([2, 20], [8, 20]);
    expect(signal.corpusShare.growth).toBeCloseTo(3);
    expect(signal.subScores.growth).toBe(0.6);
  });

  it('corpus trop petit : croissance inconnue, jamais inventée', () => {
    expect(shareGrowth(3, 4, 1, 20)).toBeNull();
  });

  it('Z robuste : valeur, MAD nul et historique court', () => {
    expect(robustZScore(10, [1, 2, 3, 4, 5, 6]).value).toBeCloseTo((0.6745 * 6.5) / 1.5);
    expect(robustZScore(10, [2, 2, 2, 2, 2, 2]).reason).toBe('MAD_ZERO');
    expect(robustZScore(10, [1, 2]).reason).toBe('INSUFFICIENT_HISTORY');
  });

  it('marque périmé un signal non redétecté sans toucher à son score', async () => {
    const old = { id: 'old', entity_name: 'Disparu', entity_type: 'TOPIC', score: 0.8, stale_since: null };
    const { prisma, service } = build([2, 10], [2, 10], [old]);
    await service.detectWeakSignals('p', { now: NOW });
    expect(prisma.weakSignal.updateMany).toHaveBeenCalledWith({
      where: { project_id: 'p', id: { in: ['old'] } },
      data: { stale_since: expect.any(Date) },
    });
  });
});
