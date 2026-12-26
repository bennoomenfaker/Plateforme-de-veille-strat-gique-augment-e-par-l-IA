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
    risk: {
      create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'risk-1', ...data })),
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'risk-1', ...data })),
      delete: jest.fn(),
    },
    riskHistory: {
      create: jest.fn().mockResolvedValue({ id: 'hist-1' }),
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
});
