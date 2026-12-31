import { GuidedAnalysisService, validateItems } from './guided-analysis.service';

const refs = new Map([['E1', 'ev-1']]);
const item = {
  category: 'THREAT', title: 'Concurrence accrue', why: 'La preuve E1 décrit un nouvel entrant.',
  evidence: ['E1'], recommendation: 'Suivre ce concurrent chaque mois', probability: 3, impact: 4,
  probability_why: 'annonce officielle', impact_why: 'marché visé',
};

describe('analyse guidée', () => {
  it('garde un élément expliqué et sourcé', () => {
    expect(validateItems({ items: [item] }, refs).accepted[0].evidenceIds).toEqual(['ev-1']);
  });
  it('écarte preuve inventée, absence de pourquoi et catégorie inconnue', () => {
    const bad = [{ ...item, evidence: ['E1', 'E9'] }, { ...item, why: 'oui' }, { ...item, category: 'X' }];
    expect(validateItems({ items: bad }, refs)).toMatchObject({ accepted: [], rejected: 3 });
  });
  it('une proposition déjà traitée ne crée rien une seconde fois', async () => {
    const prisma: any = {
      insight: {
        findFirst: jest.fn().mockResolvedValue({ id: 'i' }),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const decisions: any = { createRisk: jest.fn() };
    await expect(new GuidedAnalysisService(prisma, {} as any, decisions).decide('p', 'i', 'u', true))
      .rejects.toThrow('déjà été traitée');
    expect(decisions.createRisk).not.toHaveBeenCalled();
  });
});
