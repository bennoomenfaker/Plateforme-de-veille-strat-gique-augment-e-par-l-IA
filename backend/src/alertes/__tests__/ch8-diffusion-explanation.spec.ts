import { DiffusionExplanationService } from '../diffusion-explanation.service';

describe('CH-8 — diffusion expliquée', () => {
  it('explique pourquoi une alerte risque est diffusée et expose ses preuves', async () => {
    const prisma: any = {
      alert: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'a1', projectId: 'p1', title: 'Risque critique', severity: 'CRITICAL',
          status: 'DETECTED', alert_type: 'RISK', is_validated: true,
          message: 'msg', createdAt: new Date(),
          source_entity_type: 'Risk', source_entity_id: 'risk1',
          explanation: {
            why: 'Criticité backend 20/25 (seuil critique >= 15).',
            severity_rationale: 'Sévérité CRITICAL : criticité 20/25.',
            evidence_count: 2,
          },
          notifications: [], deliveries: [],
          project: { nom: 'P' },
        }),
      },
      risk: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'risk1', title: 'Risque X', level: 'CRITICAL', criticality: 20,
          probability: 5, impact: 4, evidence_ids: ['e1'], hypothesis_ids: [], validation_status: 'VALIDATED',
        }),
      },
      evidence: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'e1', claim: 'Affirmation', polarity: 'SUPPORT', verified: true, reliability_grade: 'HIGH', source_url: 'https://exemple.test/a' },
        ]),
      },
      recommendation: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'rec1', title: 'Agir', proposed_action: 'Renforcer X', priority: 'HIGH', status: 'PROPOSED', source_risk_id: 'risk1' },
        ]),
      },
    };
    const service = new DiffusionExplanationService(prisma);
    const out: any = await service.explainAlertDiffusion('p1', 'a1');
    expect(out.why_diffused).toContain('Criticité backend 20/25 (seuil critique >= 15).');
    expect(out.source.detail.type).toBe('RISK');
    expect(out.evidence_support).toHaveLength(1);
    expect(out.actionable_recommendations[0]).toMatchObject({ id: 'rec1', proposed_action: 'Renforcer X' });
    expect(out.limits.length).toBeGreaterThan(0);
  });

  it('évaluation méthodologique descriptive avec limites explicites', async () => {
    const prisma: any = {
      processedItem: { count: jest.fn().mockResolvedValue(10) },
      documentQualification: { count: jest.fn().mockResolvedValue(8) },
      alert: { groupBy: jest.fn().mockResolvedValue([{ status: 'DETECTED', _count: { _all: 3 } }, { status: 'RESOLVED', _count: { _all: 1 } }]) },
      risk: { findMany: jest.fn().mockResolvedValue([{ id: 'r1', level: 'HIGH', evidence_ids: ['e1', 'e2'], validation_status: 'VALIDATED' }]) },
      recommendation: { findMany: jest.fn().mockResolvedValue([{ id: 'rec1', status: 'PROPOSED', priority: 'HIGH', evidence_ids: ['e1'] }]) },
      documentQualificationReview: { findMany: jest.fn().mockResolvedValue([{ decision: 'APPROVED' }, { decision: 'APPROVED' }, { decision: 'REJECTED' }]) },
      evidence: { findMany: jest.fn().mockResolvedValue([{ id: 'e1', verified: true }, { id: 'e2', verified: false }]) },
    };
    const service = new DiffusionExplanationService(prisma);
    const out: any = await service.methodologicalEvaluation('p1');
    expect(out.coverage).toMatchObject({ processed_items: 10, qualified_current: 8, coverage_rate: 0.8, unqualified: 2 });
    expect(out.alerts.total).toBe(4);
    expect(out.evidence_quality).toMatchObject({ referenced: 2, verified: 1, verified_rate_on_referenced: 0.5 });
    expect(out.human_review).toMatchObject({ approved: 2, rejected: 1 });
    expect(out.limits.join(' ')).toMatch(/échantillon étiqueté indépendant/i);
  });
});
