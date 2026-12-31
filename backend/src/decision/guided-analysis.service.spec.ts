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
  it('injecte le cadrage projet focalisé dans le prompt de décision', async () => {
    const prisma: any = {
      projectObjective: { findMany: jest.fn().mockResolvedValue([{ content: 'Croître', axes: [{ name: 'Marché', hypotheses: [{ id: 'h-1', content: 'Le marché augmente', collection_plans: [] }] }] }]) },
      evidence: { findMany: jest.fn().mockResolvedValue([{ id: 'ev-1', enriched_item_id: 'en-1', analysis_version: 1, hypothesis_id: 'h-1', polarity: 'SUPPORT', quote: 'croissance marché' }]) },
      enrichedItem: { findMany: jest.fn().mockResolvedValue([{ id: 'en-1', processed_item_id: 'doc-1', analysis_version: 1 }]) },
      processedItem: { findMany: jest.fn().mockResolvedValue([{ id: 'doc-1', article_url: 'https://example.test/a', source_url: 'https://example.test', source_name: 'Source', title: 'Article', content_clean: 'Croissance du marché' }]) },
      craapEvaluation: { findMany: jest.fn().mockResolvedValue([]) },
      weakSignal: { findMany: jest.fn().mockResolvedValue([]) },
      insight: { findUnique: jest.fn(), create: jest.fn() },
    };
    const llm: any = { generate: jest.fn().mockResolvedValue('{"items":[]}'), parseJsonResponse: jest.fn().mockReturnValue({ items: [] }), primaryModel: 'test-model' };
    const context: any = { build: jest.fn().mockResolvedValue({}), serialize: jest.fn().mockReturnValue('DESCRIPTION + PROBLÉMATIQUE + PÉRIMÈTRES') };
    const service = new GuidedAnalysisService(prisma, llm, {} as any, context);

    await service.analyze('p-1', 'h-1');

    expect(context.build).toHaveBeenCalledWith('p-1');
    expect(context.serialize).toHaveBeenCalledWith({}, { hypothesisId: 'h-1' });
    expect(llm.generate.mock.calls[0][0]).toContain('DESCRIPTION + PROBLÉMATIQUE + PÉRIMÈTRES');
  });
  it('une proposition déjà traitée ne crée rien une seconde fois', async () => {
    const prisma: any = {
      insight: {
        findFirst: jest.fn().mockResolvedValue({ id: 'i' }),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const decisions: any = { createRisk: jest.fn() };
    await expect(new GuidedAnalysisService(prisma, {} as any, decisions, {} as any).decide('p', 'i', 'u', true))
      .rejects.toThrow('déjà été traitée');
    expect(decisions.createRisk).not.toHaveBeenCalled();
  });
});
