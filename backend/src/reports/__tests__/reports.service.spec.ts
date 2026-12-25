import { esc, ReportsService } from '../reports.service';

describe('ReportsService — 19 sections HTML sécurisé et export PDF', () => {
  const makeMocks = () => {
    const prisma = {
      project: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'p1',
          nom: 'Projet <script>alert(1)</script>',
          description: 'Desc',
          problematique: 'Problématique stratégique',
          monitoring_type: 'COMPETITIVE',
          frequency: 'DAILY',
          keywords: ['aviation'],
          risk_thresholds: null,
          organisation: { nom: 'Org Demo' },
          objectives: [],
          perimeters: [],
          qualification_competitors: [],
          start_date: new Date('2026-12-01'),
          end_date: null,
        }),
      },
      rawItem: { count: jest.fn().mockResolvedValue(10) },
      processedItem: { count: jest.fn().mockResolvedValue(8) },
      enrichedItem: { count: jest.fn().mockResolvedValue(6) },
      documentQualification: {
        findMany: jest.fn().mockResolvedValue([
          { decision: 'KEEP' },
          { decision: 'REVIEW' },
          { decision: 'EXCLUDE' },
        ]),
      },
      evidence: { findMany: jest.fn().mockResolvedValue([]) },
      hypothesisEvaluation: { findMany: jest.fn().mockResolvedValue([]) },
      insight: { findMany: jest.fn().mockResolvedValue([]) },
      risk: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'r1',
            title: 'Risque test',
            description: 'Desc',
            probability: 4,
            probability_justification: 'Justif P',
            impact: 5,
            impact_justification: 'Justif I',
            criticality: 20,
            level: 'CRITICAL',
            validation_status: 'VALIDATED',
            preventive_measures: 'Plan B',
            corrective_measures: null,
          },
        ]),
      },
      recommendation: { findMany: jest.fn().mockResolvedValue([]) },
      actionPlan: { findMany: jest.fn().mockResolvedValue([]) },
      watchQuestionAnswer: { findMany: jest.fn().mockResolvedValue([]) },
      sourceRegistry: { findMany: jest.fn().mockResolvedValue([]) },
    };

    const crossDocument = {
      analyzeProject: jest.fn().mockResolvedValue({
        summary: {
          independent_sources_total: 2,
          convergences_count: 1,
          contradictions_count: 0,
          weak_signals_count: 1,
        },
        convergences: [],
        contradictions: [],
        evolutions: { trending_up: [], trending_down: [], emerging: [] },
        weak_signals: [],
        uncertainties: [],
        methodological_note: 'Note méthodologique de test.',
      }),
    };

    return { prisma, crossDocument };
  };

  it('échappe correctement les caractères HTML dangereux', () => {
    expect(esc('<script>"x\'&')).toBe('&lt;script&gt;&quot;x&#39;&amp;');
  });

  it('génère un rapport HTML complet contenant la matrice SVG 5×5 et échappant le XSS', async () => {
    const { prisma, crossDocument } = makeMocks();
    const service = new ReportsService(prisma as any, crossDocument as any);
    const html = await service.generateProjectReport('p1');

    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('Matrice de criticité 5 × 5');
    expect(html).toContain('<svg');
    expect(html).toContain('19.');
    expect(html).toContain('20/25');
  });

  it('génère un binaire PDF valide commençant par %PDF-', async () => {
    const { prisma, crossDocument } = makeMocks();
    const service = new ReportsService(prisma as any, crossDocument as any);
    const pdf = await service.generateProjectReportPdf('p1');

    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(500);
  });
});
