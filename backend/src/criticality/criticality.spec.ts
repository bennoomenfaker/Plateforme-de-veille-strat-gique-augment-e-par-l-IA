import { assess, deadlineOf, summarize } from './criticality.rules';
import { CriticalityService } from './criticality.service';

describe('Criticité de l’information', () => {
  it('suit la grille 4×4, y compris les scores ambigus', () => {
    expect(assess(1, 4, null)).toMatchObject({
      score: 4,
      zone: 'YELLOW',
      action: 'Surveiller',
    });
    expect(assess(2, 2, null).action).toBe('Archiver');
    expect(assess(4, 4, null)).toMatchObject({
      zone: 'RED',
      adjusted_score: null,
    });
  });

  it('la variante AMDEC avertit sans changer la zone officielle', () => {
    expect(assess(4, 4, 0.5)).toMatchObject({
      zone: 'RED',
      adjusted_score: 4,
      adjusted_zone: 'YELLOW',
      weak_source: true,
    });
  });

  it('fixe les délais et compte les zones', () => {
    expect(deadlineOf('RED', new Date(0))?.getTime()).toBe(4 * 3_600_000);
    expect(deadlineOf('GREEN')).toBeNull();
    expect(
      summarize([{ impact: 3, urgency: 3, status: 'PENDING' }]),
    ).toMatchObject({ ORANGE: 1, pending: 1 });
  });

  it('refuse un document d’un autre projet et une note hors échelle', async () => {
    const prisma = {
      processedItem: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new CriticalityService(prisma as any, {} as any, {} as any);
    await expect(
      service.save('p', 'x', 'u', { impact: 2, urgency: 2 }),
    ).rejects.toThrow('introuvable');
    prisma.processedItem.findFirst.mockResolvedValue({ id: 'x' });
    await expect(
      service.save('p', 'x', 'u', { impact: 5, urgency: 2 }),
    ).rejects.toThrow('1 à 4');
  });

  it('empêche une proposition IA de remplacer une criticité déjà validée', async () => {
    const tx = {
      $queryRaw: jest.fn(),
      informationCriticality: {
        findUnique: jest.fn().mockResolvedValue({ status: 'VALIDATED' }),
        upsert: jest.fn(),
      },
    };
    const prisma = {
      processedItem: { findFirst: jest.fn().mockResolvedValue({ id: 'x' }) },
      $transaction: jest.fn((callback) => callback(tx)),
    };
    const service = new CriticalityService(prisma as any, {} as any, {} as any);
    await expect(
      service.save(
        'p',
        'x',
        'u',
        {
          impact: 2,
          urgency: 2,
          impact_rationale: 'r',
          urgency_rationale: 'r',
        },
        'LLM',
      ),
    ).rejects.toThrow('déjà validée');
    expect(tx.informationCriticality.upsert).not.toHaveBeenCalled();
  });
});
