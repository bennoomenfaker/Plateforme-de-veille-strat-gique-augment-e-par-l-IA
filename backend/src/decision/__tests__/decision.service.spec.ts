import { BadRequestException, NotFoundException } from '@nestjs/common';
import { DecisionService } from '../decision.service';

describe('DecisionService — règles métier et isolation projet', () => {
  const PROJECT_A = 'proj-a';
  const USER_1 = 'user-1';

  const makePrisma = () => ({
    project: {
      findUnique: jest.fn().mockResolvedValue({ risk_thresholds: null }),
    },
    evidence: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    projectHypothesis: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    insight: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
    },
    weakSignal: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
    risk: {
      create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'risk-1', ...data })),
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'risk-1', ...data })),
      delete: jest.fn(),
    },
    riskHistory: {
      create: jest.fn().mockResolvedValue({ id: 'hist-1' }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    documentQualificationReview: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    craapEvaluationReview: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    recommendation: {
      create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'rec-1', ...data })),
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
    },
    $transaction: jest.fn().mockImplementation(async (fn) => fn(prisma)),
  });

  let prisma: ReturnType<typeof makePrisma>;
  let service: DecisionService;

  beforeEach(() => {
    prisma = makePrisma();
    service = new DecisionService(prisma as any);
  });

  it('refuse un risque sans justification de probabilité ou d’impact', async () => {
    await expect(
      service.createRisk(PROJECT_A, USER_1, {
        title: 'Risque test',
        description: 'Description détaillée',
        probability: 3,
        probability_justification: '',
        impact: 4,
        impact_justification: 'Impact financier élevé',
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.createRisk(PROJECT_A, USER_1, {
        title: 'Risque test',
        description: 'Description détaillée',
        probability: 3,
        probability_justification: 'Signal observé',
        impact: 4,
        impact_justification: 'ok',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('refuse de convertir directement une opportunité en risque', async () => {
    prisma.insight.findFirst.mockResolvedValueOnce({
      id: 'opp-1',
      category: 'OPPORTUNITY',
    });

    await expect(
      service.createRisk(PROJECT_A, USER_1, {
        title: 'Opportunité déguisée',
        description: 'Ne doit pas devenir un risque',
        probability: 4,
        probability_justification: 'Tendance confirmée',
        impact: 4,
        impact_justification: 'Gain potentiel élevé',
        source_insight_id: 'opp-1',
      }),
    ).rejects.toThrow(/opportunité/i);
  });

  it('calcule automatiquement criticité et niveau côté serveur et écrit l’historique', async () => {
    const created = await service.createRisk(PROJECT_A, USER_1, {
      title: 'Rupture supply chain',
      description: 'Tension sur fournisseur clé',
      probability: 4,
      probability_justification: 'Retards signalés sur 3 mois',
      impact: 5,
      impact_justification: 'Arrêt possible de production',
    });

    expect(created.criticality).toBe(20);
    expect(created.level).toBe('CRITICAL');
    expect(created.validation_status).toBe('PROPOSED');
    expect(prisma.riskHistory.create).toHaveBeenCalledTimes(1);
  });

  it('refuse une preuve appartenant à un autre projet', async () => {
    prisma.evidence.findMany.mockResolvedValueOnce([]); // preuve absente dans PROJECT_A

    await expect(
      service.createRisk(PROJECT_A, USER_1, {
        title: 'Risque inter-projet',
        description: 'Preuve d’un autre projet',
        probability: 2,
        probability_justification: 'Justification valable',
        impact: 3,
        impact_justification: 'Justification valable',
        evidence_ids: ['foreign-ev-id'],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('retourne 404 pour un risque absent du projet', async () => {
    prisma.risk.findFirst.mockResolvedValueOnce(null);
    await expect(service.getRiskDetail(PROJECT_A, 'missing-risk')).rejects.toThrow(
      NotFoundException,
    );
  });

  // Lot 5 : un analyste peut relier explicitement un signal faible à un
  // risque qu'il interprète. Le signal ne crée jamais le risque seul :
  // P, I et leurs justifications restent obligatoires et contrôlés ici.
  it('lie un signal faible du même projet au risque créé par l’analyste', async () => {
    prisma.weakSignal.findFirst.mockResolvedValueOnce({
      id: 'ws-1',
      review_status: 'VALIDATED',
    });

    const created = await service.createRisk(PROJECT_A, USER_1, {
      title: 'Risque interprété depuis un signal',
      description: 'Signal corroboré par plusieurs documents',
      probability: 3,
      probability_justification: 'Signal validé et corroboré',
      impact: 4,
      impact_justification: 'Exposition stratégique directe',
      source_weak_signal_id: 'ws-1',
    });

    expect(created.source_weak_signal_id).toBe('ws-1');
    expect(created.validation_status).toBe('PROPOSED');
    expect(prisma.weakSignal.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ws-1', project_id: PROJECT_A },
      }),
    );
  });

  it('refuse un signal faible appartenant à un autre projet', async () => {
    prisma.weakSignal.findFirst.mockResolvedValueOnce(null);

    await expect(
      service.createRisk(PROJECT_A, USER_1, {
        title: 'Risque inter-projet signal',
        description: 'Signal absent du projet courant',
        probability: 3,
        probability_justification: 'Justification valable',
        impact: 3,
        impact_justification: 'Justification valable',
        source_weak_signal_id: 'foreign-ws',
      }),
    ).rejects.toThrow(/signal faible/i);
  });

  it('refuse de lier un signal faible rejeté par un analyste', async () => {
    prisma.weakSignal.findFirst.mockResolvedValueOnce({
      id: 'ws-rejected',
      review_status: 'REJECTED',
    });

    await expect(
      service.createRisk(PROJECT_A, USER_1, {
        title: 'Risque depuis signal rejeté',
        description: 'Signal explicitement écarté',
        probability: 3,
        probability_justification: 'Justification valable',
        impact: 3,
        impact_justification: 'Justification valable',
        source_weak_signal_id: 'ws-rejected',
      }),
    ).rejects.toThrow(/rejeté/i);
  });

  // Post PR #9 : un insight valide ne doit jamais court-circuiter le
  // contrôle du signal faible fourni en même temps.
  it('refuse un insight valide associé à un signal faible rejeté', async () => {
    prisma.insight.findFirst.mockResolvedValueOnce({
      id: 'insight-1',
      category: 'THREAT',
    });
    prisma.weakSignal.findFirst.mockResolvedValueOnce({
      id: 'ws-rejected',
      review_status: 'REJECTED',
    });

    await expect(
      service.createRisk(PROJECT_A, USER_1, {
        title: 'Risque combiné invalide',
        description: 'Insight valide mais signal rejeté',
        probability: 3,
        probability_justification: 'Justification valable',
        impact: 3,
        impact_justification: 'Justification valable',
        source_insight_id: 'insight-1',
        source_weak_signal_id: 'ws-rejected',
      }),
    ).rejects.toThrow(/rejeté/i);
    expect(prisma.weakSignal.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ws-rejected', project_id: PROJECT_A },
      }),
    );
  });

  it('accepte un insight valide associé à un signal faible du même projet', async () => {
    prisma.insight.findFirst.mockResolvedValueOnce({
      id: 'insight-1',
      category: 'THREAT',
    });
    prisma.weakSignal.findFirst.mockResolvedValueOnce({
      id: 'ws-1',
      review_status: 'VALIDATED',
    });

    const created = await service.createRisk(PROJECT_A, USER_1, {
      title: 'Risque combiné valide',
      description: 'Insight et signal contrôlés indépendamment',
      probability: 3,
      probability_justification: 'Justification valable',
      impact: 3,
      impact_justification: 'Justification valable',
      source_insight_id: 'insight-1',
      source_weak_signal_id: 'ws-1',
    });

    expect(created.source_insight_id).toBe('insight-1');
    expect(created.source_weak_signal_id).toBe('ws-1');
  });

  it('met à jour le signal source d’un risque existant après validation projet', async () => {
    prisma.risk.findFirst.mockResolvedValueOnce({
      id: 'risk-1',
      probability: 2,
      impact: 3,
      probability_justification: 'Justification existante',
      impact_justification: 'Justification existante',
      evidence_ids: [],
      hypothesis_ids: [],
      source_weak_signal_id: null,
      title: 'Risque existant',
      description: 'Description existante',
      origin: 'ANALYST',
      time_horizon: null,
      consequences: null,
      preventive_measures: null,
      corrective_measures: null,
      proposed_owner: null,
    });
    prisma.weakSignal.findFirst.mockResolvedValueOnce({
      id: 'ws-2',
      review_status: 'TO_VERIFY',
    });

    const updated = await service.updateRisk(PROJECT_A, 'risk-1', USER_1, {
      source_weak_signal_id: 'ws-2',
      change_reason: 'Liaison Lot 5 signal -> risque',
    });

    expect(updated.source_weak_signal_id).toBe('ws-2');
  });

  // Lot 2 (phase analyse) — une preuve non vérifiée ne soutient aucune
  // conclusion stratégique : ni risque, ni recommandation.
  it('refuse un risque lié à une preuve non vérifiée', async () => {
    prisma.evidence.findMany.mockResolvedValueOnce([
      { id: 'ev-unverified', verified: false },
    ]);

    await expect(
      service.createRisk(PROJECT_A, USER_1, {
        title: 'Risque sur preuve non vérifiée',
        description: 'Citation inventée par le LLM',
        probability: 3,
        probability_justification: 'Justification valable',
        impact: 3,
        impact_justification: 'Justification valable',
        evidence_ids: ['ev-unverified'],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('refuse une recommandation liée à une preuve non vérifiée', async () => {
    prisma.evidence.findMany.mockResolvedValueOnce([
      { id: 'ev-unverified', verified: false },
    ]);

    await expect(
      service.createRecommendation(PROJECT_A, USER_1, {
        title: 'Recommandation sans preuve valide',
        strategic_finding: 'Constat non étayé',
        proposed_action: 'Action proposée',
        evidence_ids: ['ev-unverified'],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('accepte une recommandation liée à une preuve vérifiée du projet', async () => {
    prisma.evidence.findMany.mockResolvedValueOnce([
      { id: 'ev-verified', verified: true },
    ]);

    const created = await service.createRecommendation(PROJECT_A, USER_1, {
      title: 'Recommandation étayée',
      strategic_finding: 'Constat vérifié',
      proposed_action: 'Action proposée',
      evidence_ids: ['ev-verified'],
    });

    expect(created.id).toBe('rec-1');
    expect(created.evidence_ids).toEqual(['ev-verified']);
  });

  // Lot 5 (étape G) : opportunités et menaces séparées des risques P×I,
  // classification identifiée (VALIDATED) vs hypothèse (PROPOSED).
  it('expose menaces séparées et directions stratégiques sans les convertir en criticité', async () => {
    const opp = {
      id: 'opp-1',
      title: 'Nouveau segment',
      description: 'Opportunité',
      status: 'VALIDATED',
      origin: 'LLM_VALIDATED_TWO_STAGE',
      evidence_count: 2,
      metadata: null,
      hypothesisEvaluationLinks: [
        { hypothesis_evaluation_id: 'he1', evaluation: { hypothesis_id: 'h1' } },
      ],
      created_at: new Date(),
    };
    const threatHyp = {
      id: 'thr-1',
      title: 'Pression concurrentielle',
      description: 'Même évolution, lecture menace',
      status: 'PROPOSED',
      origin: 'LLM_VALIDATED_TWO_STAGE',
      evidence_count: 1,
      metadata: null,
      hypothesisEvaluationLinks: [
        { hypothesis_evaluation_id: 'he1', evaluation: { hypothesis_id: 'h1' } },
      ],
      created_at: new Date(),
    };
    prisma.insight.findMany
      .mockResolvedValueOnce([opp])
      .mockResolvedValueOnce([threatHyp]);
    prisma.risk.findMany.mockResolvedValueOnce([
      {
        id: 'r1',
        probability: 2,
        impact: 3,
        criticality: 6,
        level: 'MODERATE',
        validation_status: 'PROPOSED',
        title: 'Risque distinct',
        time_horizon: null,
        proposed_owner: null,
      },
    ]);

    const matrix: any = await service.getRiskMatrix(PROJECT_A);

    expect(matrix.summary.opportunities_count).toBe(1);
    expect(matrix.summary.threats_count).toBe(1);
    expect(matrix.threats_separate).toHaveLength(1);
    expect(matrix.strategic_directions.opportunities.identified).toBe(1);
    expect(matrix.strategic_directions.opportunities.hypothesis).toBe(0);
    expect(matrix.strategic_directions.threats.hypothesis).toBe(1);
    expect(matrix.strategic_directions.threats.items[0].hypothesis_ids).toEqual(['h1']);
    // La même hypothèse h1 porte une opportunité identifiée ET une menace
    // hypothèse : les deux lectures coexistent, jamais fusionnées.
    expect(matrix.strategic_directions.note).toMatch(/jamais fusionnées/);
    // Aucune criticité n'est fabriquée pour opportunités/menaces.
    expect(matrix.strategic_directions.opportunities.items[0].criticality).toBeUndefined();
    expect(matrix.strategic_directions.threats.items[0].criticality).toBeUndefined();
  });

  it('agrège les seuls journaux disponibles, triés et filtrés par projet', async () => {
    prisma.documentQualificationReview.findMany.mockResolvedValueOnce([
      {
        id: 'q-review',
        processed_item_id: 'doc-1',
        decision: 'APPROVED',
        comment: 'Validé',
        created_at: new Date('2026-01-03T00:00:00Z'),
      },
    ]);
    prisma.craapEvaluationReview.findMany.mockResolvedValueOnce([
      {
        id: 'craap-review',
        processed_item_id: 'doc-2',
        action: 'CORRECTED',
        comment: 'Correction documentée',
        created_at: new Date('2026-01-02T00:00:00Z'),
      },
    ]);
    prisma.riskHistory.findMany.mockResolvedValueOnce([
      {
        id: 'risk-change',
        risk_id: 'risk-1',
        validation_status: 'VALIDATED',
        change_reason: 'Revue analyste',
        created_at: new Date('2026-01-01T00:00:00Z'),
      },
    ]);

    const result = await service.getValidationHistory(PROJECT_A, 10);

    expect(result.events.map((event) => event.domain)).toEqual([
      'QUALIFICATION',
      'CRAAP',
      'RISK',
    ]);
    expect(result.sources).toEqual({ QUALIFICATION: 1, CRAAP: 1, RISK: 1 });
    expect(result.not_covered.join(' ')).toMatch(/recommandations/);
    expect(prisma.documentQualificationReview.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { project_id: PROJECT_A }, take: 10 }),
    );
    expect(prisma.craapEvaluationReview.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { project_id: PROJECT_A }, take: 10 }),
    );
    expect(prisma.riskHistory.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { project_id: PROJECT_A }, take: 10 }),
    );
  });

  it('borne la limite de chaque source à 200 événements', async () => {
    await service.getValidationHistory(PROJECT_A, 1000);

    expect(prisma.documentQualificationReview.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 200 }),
    );
  });
});
