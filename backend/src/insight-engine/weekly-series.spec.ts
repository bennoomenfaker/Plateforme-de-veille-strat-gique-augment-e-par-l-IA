import { weeklyShareSeries } from './weekly-series';

const day = 86_400_000;

describe('weeklyShareSeries — semaines UTC complètes', () => {
  it('exclut les semaines partielles et la semaine en cours; déduplique les identifiants', () => {
    const now = new Date('2026-03-30T10:00:00.000Z'); // lundi UTC
    const docs = [
      ...Array.from({ length: 5 }, (_, i) => ({
        id: `d${i}`,
        date: new Date('2026-03-23T12:00:00.000Z'),
        matches: i < 2,
      })),
      // Même identifiant : ne doit pas augmenter le numérateur ni le dénominateur.
      { id: 'd0', date: new Date('2026-03-24T12:00:00.000Z'), matches: true },
      ...Array.from({ length: 5 }, (_, i) => ({
        id: `old${i}`,
        date: new Date('2026-03-22T23:59:59.999Z'),
        matches: true,
      })),
      ...Array.from({ length: 5 }, (_, i) => ({
        id: `current${i}`,
        date: new Date('2026-03-30T00:01:00.000Z'),
        matches: true,
      })),
    ];

    const result = weeklyShareSeries(docs, now, 14);
    expect(result).toHaveLength(1);
    expect(result[0].date.toISOString()).toBe('2026-03-23T00:00:00.000Z');
    expect(result[0].corpusDocuments).toBe(5);
    expect(result[0].matchingDocuments).toBe(2);
    expect(result[0].value).toBe(0.4);
  });

  it('compte la borne exacte d’une semaine complète à partir du lundi 00:00 UTC', () => {
    const now = new Date('2026-03-30T00:00:00.000Z');
    const start = new Date(now.getTime() - 14 * day);
    const docs = Array.from({ length: 5 }, (_, i) => ({
      id: `start${i}`,
      date: new Date(start.getTime() + 1),
      matches: i === 0,
    }));
    const result = weeklyShareSeries(docs, now, 14);
    expect(result).toHaveLength(1);
    expect(result[0].date.toISOString()).toBe('2026-03-16T00:00:00.000Z');
    expect(result[0].corpusDocuments).toBe(5);
  });
});
