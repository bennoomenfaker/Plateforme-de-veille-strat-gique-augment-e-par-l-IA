import {
  INSUFFICIENT_EVIDENCE_MESSAGE,
  tokenizeQuestion,
  WatchQuestionService,
} from '../watch-question.service';

describe('WatchQuestionService — réponses sourcées et garde-fous', () => {
  const PROJECT_ID = 'proj-qa';
  const USER_ID = 'user-qa';

  const makePrisma = (evidences: any[] = [], evals: any[] = []) => ({
    project: {
      findUnique: jest.fn().mockResolvedValue({
        id: PROJECT_ID,
        nom: 'Projet Test',
        problematique: 'Test',
        qcv_config: { min_independent: 2, min_relevance: 0.5, min_exploitable: 1 },
      }),
    },
    evidence: {
      findMany: jest.fn().mockResolvedValue(evidences),
    },
    hypothesisEvaluation: {
      findMany: jest.fn().mockResolvedValue(evals),
    },
    enrichedItem: {
      findMany: jest.fn().mockResolvedValue(
        evidences.map((e) => ({
          id: e.enriched_item_id,
          processed_item_id: `proc-${e.enriched_item_id}`,
          summary: e.claim,
        })),
      ),
    },
    processedItem: {
      findMany: jest.fn().mockResolvedValue(
        evidences.map((e) => ({
          id: `proc-${e.enriched_item_id}`,
          title: e.claim,
          source_name: e.source_name ?? 'Source',
          published_at: new Date('2026-12-01'),
        })),
      ),
    },
    watchQuestionAnswer: {
      create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'ans-1', ...data })),
      findMany: jest.fn().mockResolvedValue([]),
    },
  });

  it('normalise et filtre les mots vides dans tokenizeQuestion', () => {
    const tokens = tokenizeQuestion('Le marché tunisien du transport aérien est-il menacé ?');
    expect(tokens).toEqual(expect.arrayContaining(['marche', 'tunisien', 'transport', 'aerien', 'menace']));
    expect(tokens).not.toContain('le');
  });

  it('répond explicitement que les informations ne permettent pas de conclure si aucune preuve', async () => {
    const service = new WatchQuestionService(makePrisma([], []) as any);
    const res = await service.answerQuestion(PROJECT_ID, USER_ID, {
      question: 'Le marché aérien tunisien connaît-il une baisse des prix ?',
      use_llm: false,
    });

    expect(res.is_sufficient).toBe(false);
    expect(res.deterministic_verdict).toBe('INSUFFICIENT_EVIDENCE');
    expect(res.synthetic_answer).toBe(INSUFFICIENT_EVIDENCE_MESSAGE);
    expect(res.llm_used).toBe(false);
  });

  it('préserve les contradictions et dégrade gracieusement si le LLM est indisponible', async () => {
    const evidences = [
      {
        id: 'e1',
        enriched_item_id: 'en1',
        hypothesis_id: 'h1',
        claim: 'Hausse concurrence transport aérien tunisien',
        quote: 'Deux compagnies low-cost ouvrent de nouvelles lignes en Tunisie.',
        polarity: 'SUPPORT',
        reliability_grade: 'B',
        relevance: 0.85,
        weight: 0.64,
        source_url: 'https://source-a.example/article',
        independence_key: 'source-a.example',
        source_name: 'Source A',
      },
      {
        id: 'e2',
        enriched_item_id: 'en2',
        hypothesis_id: 'h1',
        claim: 'Concurrence aérien tunisien stable selon rapport',
        quote: 'Le trafic aérien reste dominé par les opérateurs historiques sans perte de part.',
        polarity: 'CONTRADICT',
        reliability_grade: 'B',
        relevance: 0.8,
        weight: 0.6,
        source_url: 'https://source-b.example/rapport',
        independence_key: 'source-b.example',
        source_name: 'Source B',
      },
    ];

    const failingLlm = {
      isAvailable: jest.fn().mockRejectedValue(new Error('Ollama offline')),
      generate: jest.fn(),
      primaryModel: 'ollama:mistral',
    };

    const service = new WatchQuestionService(makePrisma(evidences, []) as any, failingLlm as any);
    const res = await service.answerQuestion(PROJECT_ID, USER_ID, {
      question: 'Le marché tunisien du transport aérien connaît-il une évolution concurrentielle ?',
      use_llm: true,
    });

    expect(res.is_sufficient).toBe(true);
    expect(res.deterministic_verdict).toBe('MIXED_CONTRADICTORY');
    expect(res.independent_sources).toBe(2);
    expect((res.supporting_evidence as any[]).length).toBe(1);
    expect((res.contradicting_evidence as any[]).length).toBe(1);
    expect(res.llm_used).toBe(false);
    expect(res.llm_interpretation).toBeNull();
  });
});
