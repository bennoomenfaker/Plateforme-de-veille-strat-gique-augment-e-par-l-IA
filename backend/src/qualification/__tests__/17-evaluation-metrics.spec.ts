import { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as supertest from 'supertest';
import { JwtAuthGuard } from '../../auth/jwt.guard';
import { OrgAccessService } from '../../common/org-access.service';
import { QualificationController } from '../qualification.controller';
import { QualificationReviewService } from '../qualification-review.service';
import { QualificationAiService } from '../qualification-ai.service';
import { QualificationExplainabilityService } from '../qualification-explainability.service';
import { QualificationService } from '../qualification.service';

const request = supertest.default;
const PROJECT_ID = 'metrics-project';

function review(
  id: string,
  itemId: string,
  reviewerId: string,
  decision: string,
  prediction: string,
  time: string,
) {
  return {
    id,
    created_at: new Date(time),
    processed_item_id: itemId,
    reviewer_user_id: reviewerId,
    decision,
    qualification: { decision: prediction },
  };
}

describe('QualificationReviewService.evaluationMetrics', () => {
  const prisma = {
    documentQualificationReview: { findMany: jest.fn() },
  };
  const service = new QualificationReviewService(prisma as any);

  async function evaluate(rows: ReturnType<typeof review>[]) {
    prisma.documentQualificationReview.findMany.mockResolvedValue(rows);
    return service.evaluationMetrics(PROJECT_ID);
  }

  beforeEach(() => jest.clearAllMocks());

  it('mesure un document ayant une seule décision humaine', async () => {
    const result = await evaluate([
      review('r1', 'd1', 'u1', 'APPROVED', 'KEEP', '2026-01-01T00:00:00Z'),
    ]);
    expect(result.automatic_vs_human.sample_size).toBe(1);
    expect(result.automatic_vs_human.accuracy).toBe(1);
    expect(result.corpus.reference_items).toBe(1);
  });

  it('retient la dernière décision d’un historique successif sans supprimer les révisions', async () => {
    const result = await evaluate([
      review('r1', 'd1', 'u1', 'APPROVED', 'KEEP', '2026-01-01T00:00:00Z'),
      review('r2', 'd1', 'u1', 'REJECTED', 'KEEP', '2026-01-02T00:00:00Z'),
    ]);
    expect(result.corpus.reviewed_decisions).toBe(2);
    expect(result.corpus.unique_items).toBe(1);
    expect(result.automatic_vs_human.sample_size).toBe(1);
    expect(result.automatic_vs_human.confusion_matrix.EXCLUDE.KEEP).toBe(1);
  });

  it('construit un corpus unique avec plusieurs documents et historiques différents', async () => {
    const result = await evaluate([
      review('r3', 'd2', 'u1', 'REJECTED', 'EXCLUDE', '2026-01-03T00:00:00Z'),
      review('r2', 'd1', 'u1', 'REJECTED', 'KEEP', '2026-01-02T00:00:00Z'),
      review('r1', 'd1', 'u1', 'APPROVED', 'KEEP', '2026-01-01T00:00:00Z'),
    ]);
    expect(result.corpus.reviewed_decisions).toBe(3);
    expect(result.corpus.reference_items).toBe(2);
    expect(result.automatic_vs_human.sample_size).toBe(2);
  });

  it('ignore une décision humaine invalide et conserve la dernière décision valide', async () => {
    const result = await evaluate([
      review('r2', 'd1', 'u1', 'CANCELLED', 'KEEP', '2026-01-02T00:00:00Z'),
      review('r1', 'd1', 'u1', 'APPROVED', 'KEEP', '2026-01-01T00:00:00Z'),
    ]);
    expect(result.corpus.reviewed_decisions).toBe(2);
    expect(result.automatic_vs_human.sample_size).toBe(1);
    expect(result.automatic_vs_human.confusion_matrix.KEEP.KEEP).toBe(1);
  });

  it('calcule le kappa sur les documents communs entre deux évaluateurs', async () => {
    const result = await evaluate([
      review(
        'a2',
        'd2',
        'reviewer-a',
        'REJECTED',
        'EXCLUDE',
        '2026-01-04T00:00:00Z',
      ),
      review(
        'b2',
        'd2',
        'reviewer-b',
        'APPROVED',
        'KEEP',
        '2026-01-03T00:00:00Z',
      ),
      review(
        'a1',
        'd1',
        'reviewer-a',
        'APPROVED',
        'KEEP',
        '2026-01-02T00:00:00Z',
      ),
      review(
        'b1',
        'd1',
        'reviewer-b',
        'APPROVED',
        'KEEP',
        '2026-01-01T00:00:00Z',
      ),
    ]);
    expect(result.inter_annotator_agreement.pair_count).toBe(1);
    expect(result.inter_annotator_agreement.pairs[0]).toMatchObject({
      reviewer_ids: ['reviewer-a', 'reviewer-b'],
      status: 'MEASURED',
      sample_size: 2,
    });
  });

  it('ne calcule pas le kappa pour des évaluateurs sans document commun', async () => {
    const result = await evaluate([
      review(
        'a1',
        'd1',
        'reviewer-a',
        'APPROVED',
        'KEEP',
        '2026-01-02T00:00:00Z',
      ),
      review(
        'b1',
        'd2',
        'reviewer-b',
        'REJECTED',
        'EXCLUDE',
        '2026-01-01T00:00:00Z',
      ),
    ]);
    expect(result.inter_annotator_agreement.pairs[0]).toMatchObject({
      status: 'NOT_MEASURED',
      sample_size: 0,
      cohens_kappa: null,
    });
  });

  it('signale un corpus apparié insuffisant', async () => {
    const result = await evaluate([
      review(
        'a1',
        'd1',
        'reviewer-a',
        'APPROVED',
        'KEEP',
        '2026-01-02T00:00:00Z',
      ),
      review(
        'b1',
        'd1',
        'reviewer-b',
        'REJECTED',
        'KEEP',
        '2026-01-01T00:00:00Z',
      ),
    ]);
    expect(result.inter_annotator_agreement.status).toBe('NOT_MEASURED');
    expect(result.inter_annotator_agreement.pairs[0]).toMatchObject({
      status: 'NOT_MEASURED',
      sample_size: 1,
    });
  });

  it('ne produit aucun doublon d’identifiant dans le corpus de référence', async () => {
    const result = await evaluate([
      review('r2', 'd1', 'u1', 'REJECTED', 'KEEP', '2026-01-02T00:00:00Z'),
      review('r1', 'd1', 'u1', 'APPROVED', 'KEEP', '2026-01-01T00:00:00Z'),
      review('r3', 'd2', 'u1', 'APPROVED', 'KEEP', '2026-01-03T00:00:00Z'),
    ]);
    expect(result.automatic_vs_human.sample_size).toBe(2);
    expect(result.corpus.reference_items).toBe(2);
  });

  it('donne des résultats identiques lorsque l’ordre des lignes retournées varie', async () => {
    const rows = [
      review('r1', 'd1', 'u1', 'APPROVED', 'KEEP', '2026-01-01T00:00:00Z'),
      review('r2', 'd1', 'u1', 'REJECTED', 'KEEP', '2026-01-02T00:00:00Z'),
      review('r3', 'd2', 'u2', 'APPROVED', 'REVIEW', '2026-01-03T00:00:00Z'),
    ];
    const first = await evaluate(rows);
    const shuffled = await evaluate([rows[2], rows[0], rows[1]]);
    expect(shuffled).toEqual(first);
  });

  it('ne modifie ni ne supprime les lignes d’historique', async () => {
    const result = await evaluate([
      review('r1', 'd1', 'u1', 'APPROVED', 'KEEP', '2026-01-01T00:00:00Z'),
      review('r2', 'd1', 'u1', 'REJECTED', 'KEEP', '2026-01-02T00:00:00Z'),
    ]);
    expect(result.corpus.reviewed_decisions).toBe(2);
    expect(prisma.documentQualificationReview.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { project_id: PROJECT_ID } }),
    );
    expect(Object.keys(prisma.documentQualificationReview)).toEqual([
      'findMany',
    ]);
  });

  // Calibration post PR #9 : le seuil de 30 porte sur les documents de
  // référence exploitables (cas transmis à evaluateClassification), pas
  // sur le nombre total de révisions humaines.
  it('signale un corpus insuffisant malgré 35 décisions sur 8 documents', async () => {
    const rows: ReturnType<typeof review>[] = [];
    // 3 documents avec 5 révisions + 5 documents avec 4 révisions = 35.
    for (let doc = 1; doc <= 8; doc += 1) {
      const revisions = doc <= 3 ? 5 : 4;
      for (let rev = 0; rev < revisions; rev += 1) {
        rows.push(
          review(
            `d${doc}-r${rev}`,
            `d${doc}`,
            'u1',
            rev % 2 === 0 ? 'APPROVED' : 'REJECTED',
            'KEEP',
            `2026-01-${String(doc).padStart(2, '0')}T00:0${rev}:00Z`,
          ),
        );
      }
    }
    const result = await evaluate(rows);
    expect(result.corpus.reviewed_decisions).toBe(35);
    expect(result.corpus.unique_items).toBe(8);
    expect(result.corpus.reference_items).toBe(8);
    expect(result.calibration.status).toBe('INSUFFICIENT_CORPUS');
    expect(result.calibration.minimum_reference_size).toBe(30);
  });

  it('rend la calibration éligible avec 30 documents de référence uniques', async () => {
    const rows: ReturnType<typeof review>[] = [];
    for (let doc = 1; doc <= 30; doc += 1) {
      rows.push(
        review(
          `r${doc}`,
          `d${doc}`,
          'u1',
          'APPROVED',
          'KEEP',
          `2026-01-${String(doc).padStart(2, '0')}T00:00:00Z`,
        ),
      );
    }
    const result = await evaluate(rows);
    expect(result.corpus.reviewed_decisions).toBe(30);
    expect(result.corpus.reference_items).toBe(30);
    expect(result.calibration.status).toBe('ELIGIBLE_FOR_REVIEW');
    expect(result.calibration.changes_applied).toBe(false);
  });

  it('signale un corpus insuffisant avec 30 décisions mais moins de 30 documents exploitables', async () => {
    const rows: ReturnType<typeof review>[] = [];
    // 29 documents uniques valides, puis une révision supplémentaire sur
    // le premier document : 30 décisions, 29 références exploitables.
    for (let doc = 1; doc <= 29; doc += 1) {
      rows.push(
        review(
          `r${doc}`,
          `d${doc}`,
          'u1',
          'APPROVED',
          'KEEP',
          `2026-01-${String(doc).padStart(2, '0')}T00:00:00Z`,
        ),
      );
    }
    rows.push(review('r-extra', 'd1', 'u1', 'REJECTED', 'KEEP', '2026-02-01T00:00:00Z'));
    const result = await evaluate(rows);
    expect(result.corpus.reviewed_decisions).toBe(30);
    expect(result.corpus.unique_items).toBe(29);
    expect(result.corpus.reference_items).toBe(29);
    expect(result.calibration.status).toBe('INSUFFICIENT_CORPUS');
  });

  it('exclut du corpus de référence les documents dont la prédiction est invalide', async () => {
    const rows: ReturnType<typeof review>[] = [];
    for (let doc = 1; doc <= 30; doc += 1) {
      rows.push(
        review(
          `r${doc}`,
          `d${doc}`,
          'u1',
          'APPROVED',
          doc === 30 ? 'UNKNOWN_LABEL' : 'KEEP',
          `2026-01-${String(doc).padStart(2, '0')}T00:00:00Z`,
        ),
      );
    }
    const result = await evaluate(rows);
    expect(result.corpus.reviewed_decisions).toBe(30);
    expect(result.corpus.unique_items).toBe(30);
    expect(result.corpus.reference_items).toBe(29);
    expect(result.automatic_vs_human.sample_size).toBe(29);
    expect(result.calibration.status).toBe('INSUFFICIENT_CORPUS');
  });

  it('conserve une calibration déterministe lorsque l’ordre des lignes varie', async () => {
    const rows: ReturnType<typeof review>[] = [];
    for (let doc = 1; doc <= 30; doc += 1) {
      rows.push(
        review(
          `r${doc}`,
          `d${doc}`,
          'u1',
          doc % 2 === 0 ? 'REJECTED' : 'APPROVED',
          'KEEP',
          `2026-01-${String(doc).padStart(2, '0')}T00:00:00Z`,
        ),
      );
    }
    const first = await evaluate(rows);
    const shuffled = await evaluate([...rows].reverse());
    expect(shuffled).toEqual(first);
    expect(first.calibration.status).toBe('ELIGIBLE_FOR_REVIEW');
  });
});

describe('GET qualification evaluation endpoint', () => {
  let app: INestApplication;
  const metrics = {
    version: 'qualification-metrics-v2',
    automatic_vs_human: { status: 'NOT_MEASURED', sample_size: 0 },
  };
  const reviewService = {
    evaluationMetrics: jest.fn().mockResolvedValue(metrics),
  };
  const orgAccess = {
    assertProjectRead: jest.fn().mockResolvedValue(undefined),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [QualificationController],
      providers: [
        { provide: QualificationService, useValue: {} },
        { provide: QualificationReviewService, useValue: reviewService },
        { provide: QualificationAiService, useValue: {} },
        { provide: QualificationExplainabilityService, useValue: { explainQualification: jest.fn() } },
        { provide: OrgAccessService, useValue: orgAccess },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          context.switchToHttp().getRequest().user = { userId: 'metrics-user' };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('retourne les métriques après authentification et contrôle d’accès projet', async () => {
    const response = await request(app.getHttpServer())
      .get(`/projects/${PROJECT_ID}/qualifications/evaluation`)
      .expect(200);
    expect(response.body).toEqual(metrics);
    expect(orgAccess.assertProjectRead).toHaveBeenCalledWith(
      PROJECT_ID,
      'metrics-user',
    );
    expect(reviewService.evaluationMetrics).toHaveBeenCalledWith(PROJECT_ID);
  });
});
