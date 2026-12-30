import {
  DecisionAiService,
  probabilityFromSignal,
} from './decision-ai.service';
import { craapGlobalScore } from '../common/craap-weight';

describe('Génération assistée', () => {
  it('ne note que les dimensions CRAAP connues', () => {
    const two = {
      currency_status: 'KNOWN',
      currency_score: 2,
      relevance_status: 'KNOWN',
      relevance_score: 2,
    };
    expect(craapGlobalScore(two)).toBeNull();
    expect(
      craapGlobalScore({ ...two, accuracy_status: 'KNOWN', accuracy_score: 2 }),
    ).toBeCloseTo(2);
    expect(craapGlobalScore({})).toBeNull();
  });

  it('propose une probabilité selon la solidité du signal', () => {
    expect(probabilityFromSignal(0.8, 3)).toBe(4);
    expect(probabilityFromSignal(0.2, 1)).toBe(1);
  });

  it('refuse un signal non validé sans appeler le LLM', async () => {
    const llm = { generate: jest.fn() };
    const prisma = {
      weakSignal: {
        findFirst: async () => ({ review_status: 'PROPOSED', documents: [] }),
      },
    };
    const service = new DecisionAiService(prisma as any, llm as any, {} as any);
    await expect(service.riskFromSignal('p', 'u', 's')).rejects.toThrow(
      'Validez',
    );
    expect(llm.generate).not.toHaveBeenCalled();
  });

  it('ne crée rien si la réponse IA est incomplète', async () => {
    const decision = { createRecommendation: jest.fn() };
    const llm = {
      generate: async () => '',
      parseJsonResponse: () => ({
        recommendations: [
          { title: 'a', strategic_finding: 'b', proposed_action: 'c' },
          {},
        ],
      }),
    };
    const prisma = {
      risk: { findFirst: async () => ({ validation_status: 'VALIDATED' }) },
    };
    const service = new DecisionAiService(
      prisma as any,
      llm as any,
      decision as any,
    );
    await expect(
      service.recommendationsFromRisk('p', 'u', 'r'),
    ).rejects.toThrow('invalide');
    expect(decision.createRecommendation).not.toHaveBeenCalled();
  });
});
