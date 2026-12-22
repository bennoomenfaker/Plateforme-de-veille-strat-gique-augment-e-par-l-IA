import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { StrategicInsightService } from '../strategic-insight.service';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_PROJECT_ID = '99999999-9999-4999-8999-999999999999';
const USER_ID = '55555555-5555-4555-8555-555555555555';
const ENRICHED_ID = '22222222-2222-4222-8222-222222222222';
const EVIDENCE_ID = '33333333-3333-4333-8333-333333333333';
const EVAL_ID = '44444444-4444-4444-8444-444444444444';

function rawResponse(overrides: Record<string, any> = {}) {
  const strategic = {
    evidence_sufficient: true,
    opportunities: [
      {
        statement: 'Ouverture d’un nouveau marché',
        rationale: 'Demande croissante documentée.',
        factIds: ['f1'],
        hypothesisIds: ['hyp-1'],
      },
    ],
    threats: [
      { statement: 'Nouveau concurrent', rationale: 'Concurrent actif.', factIds: ['f1'], hypothesisIds: [] },
    ],
    risks: [
      { statement: 'Dépendance fournisseur', rationale: 'Fournisseur unique.', factIds: ['f1'], hypothesisIds: ['hyp-1'] },
    ],
    advantages: [
      { statement: 'Avance technologique', rationale: 'Brevet déposé.', factIds: ['f1'], hypothesisIds: [] },
    ],
    ...overrides,
  };
  return {
    factual: {
      citations: [{ factId: 'f1', quote: 'Citation exacte vérifiée', polarity: 'NEUTRAL' }],
    },
    strategic,
  };
}

function makeMocks() {
  const tx = {
    insight: { create: jest.fn().mockResolvedValue({ id: 'insight-1' }) },
    insightEvidence: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
    insightHypothesisEvaluation: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
  };
  const prisma: any = {
    $transaction: jest.fn(async (cb: any) => cb(tx)),
    enrichedItem: {
      findMany: jest.fn().mockResolvedValue([
        { id: ENRICHED_ID, project_id: PROJECT_ID, analysis_version: 1, raw_response: rawResponse() },
      ]),
    },
    hypothesisEvaluation: {
      findMany: jest.fn().mockResolvedValue([{ id: EVAL_ID, hypothesis_id: 'hyp-1' }]),
    },
    evidence: {
      findMany: jest.fn().mockResolvedValue([
        { id: EVIDENCE_ID, quote: 'Citation exacte vérifiée', quote_hash: 'hash-1' },
      ]),
    },
    insight: {
      findUnique: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
    },
  };
  const orgAccess: any = {
    assertProjectRead: jest.fn().mockResolvedValue(undefined),
    assertProjectWrite: jest.fn().mockResolvedValue(undefined),
  };
  const service = new StrategicInsightService(prisma, orgAccess);
  return { service, prisma, tx, orgAccess };
}

describe('StrategicInsightService', () => {
  it('persiste les 4 catégories avec preuves et évaluations du même projet', async () => {
    const { service, tx, prisma } = makeMocks();
    const res = await service.generateForProject(PROJECT_ID, USER_ID);

    expect(res.enriched_scanned).toBe(1);
    expect(res.created).toBe(4);
    expect(res.evidence_links).toBe(4);
    expect(res.hypothesis_links).toBe(2);
    expect(res.rejected_no_evidence).toBe(0);
    expect(tx.insight.create).toHaveBeenCalledTimes(4);
    const categories = tx.insight.create.mock.calls.map((c: any[]) => c[0].data.category);
    expect(categories.sort()).toEqual(['ADVANTAGE', 'OPPORTUNITY', 'RISK', 'THREAT']);
    for (const call of tx.insight.create.mock.calls) {
      const data = call[0].data;
      expect(data.project_id).toBe(PROJECT_ID);
      expect(data.status).toBe('PROPOSED');
      expect(data.type).toBe('STRATEGIC');
      expect(data.dedup_key).toBeTruthy();
      expect(data.evidence_count).toBe(1);
    }
    expect(tx.insightEvidence.createMany).toHaveBeenCalledTimes(4);
    expect(tx.insightHypothesisEvaluation.createMany).toHaveBeenCalledTimes(2);
    expect(prisma.insight.findUnique).toHaveBeenCalledTimes(4);
  });

  it('rejette une conclusion sans preuve persistée du même projet', async () => {
    const { service, prisma, tx } = makeMocks();
    prisma.evidence.findMany.mockResolvedValue([]);
    const res = await service.generateForProject(PROJECT_ID, USER_ID);
    expect(res.created).toBe(0);
    expect(res.rejected_no_evidence).toBe(4);
    expect(tx.insight.create).not.toHaveBeenCalled();
  });

  it('rejette une conclusion dont une hypothèse évaluée est absente du projet', async () => {
    const { service, prisma, tx } = makeMocks();
    prisma.hypothesisEvaluation.findMany.mockResolvedValue([]);
    const res = await service.generateForProject(PROJECT_ID, USER_ID);
    // Seules OPPORTUNITY et RISK référencent hyp-1 ; THREAT et ADVANTAGE n'en référencent aucune.
    expect(res.rejected_invalid_relation).toBe(2);
    expect(res.created).toBe(2);
    expect(tx.insight.create).toHaveBeenCalledTimes(2);
  });

  it('ignore les enrichissements sans sortie stratégique suffisante', async () => {
    const { service, prisma, tx } = makeMocks();
    prisma.enrichedItem.findMany.mockResolvedValue([
      { id: ENRICHED_ID, project_id: PROJECT_ID, analysis_version: 1, raw_response: rawResponse({ evidence_sufficient: false }) },
      { id: ENRICHED_ID, project_id: PROJECT_ID, analysis_version: 1, raw_response: { strategic: null } },
      { id: ENRICHED_ID, project_id: PROJECT_ID, analysis_version: 1, raw_response: null },
    ]);
    const res = await service.generateForProject(PROJECT_ID, USER_ID);
    expect(res.enriched_scanned).toBe(3);
    expect(res.skipped_no_strategic).toBe(3);
    expect(res.created).toBe(0);
    expect(tx.insight.create).not.toHaveBeenCalled();
  });

  it('idempotence : un insight déjà persisté est ignoré', async () => {
    const { service, prisma, tx } = makeMocks();
    prisma.insight.findUnique.mockResolvedValue({ id: 'existing' });
    const res = await service.generateForProject(PROJECT_ID, USER_ID);
    expect(res.created).toBe(0);
    expect(res.skipped_existing).toBe(4);
    expect(tx.insight.create).not.toHaveBeenCalled();
  });

  it('course sur dedup_key (P2002) : compté comme existant, pas d’erreur', async () => {
    const { service, tx } = makeMocks();
    const err: any = new Error('Unique constraint');
    err.code = 'P2002';
    tx.insight.create.mockRejectedValue(err);
    const res = await service.generateForProject(PROJECT_ID, USER_ID);
    expect(res.created).toBe(0);
    expect(res.skipped_existing).toBe(4);
  });

  it('erreur de persistance non P2002 : propagation (rollback implicite de la transaction)', async () => {
    const { service, prisma, tx } = makeMocks();
    prisma.$transaction.mockImplementation(async (cb: any) => cb(tx));
    tx.insightEvidence.createMany.mockRejectedValue(new Error('FK violation'));
    await expect(service.generateForProject(PROJECT_ID, USER_ID)).rejects.toThrow('FK violation');
  });

  it('payload stratégique invalide : rejeté sans écriture', async () => {
    const { service, prisma, tx } = makeMocks();
    const raw = rawResponse({ opportunities: [{ statement: '', rationale: 'x', factIds: ['f1'], hypothesisIds: [] }] });
    prisma.enrichedItem.findMany.mockResolvedValue([
      { id: ENRICHED_ID, project_id: PROJECT_ID, analysis_version: 1, raw_response: raw },
    ]);
    const res = await service.generateForProject(PROJECT_ID, USER_ID);
    expect(res.rejected_invalid_payload).toBe(1);
    expect(res.created).toBe(3);
    expect(tx.insight.create).toHaveBeenCalledTimes(3);
  });

  it('RBAC : lecture/écriture refusées avant tout accès DB', async () => {
    const { service, orgAccess, prisma } = makeMocks();
    orgAccess.assertProjectWrite.mockRejectedValue(new ForbiddenException('refus'));
    orgAccess.assertProjectRead.mockRejectedValue(new ForbiddenException('refus'));
    await expect(service.generateForProject(PROJECT_ID, USER_ID)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.listStrategic(PROJECT_ID, USER_ID)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.getStrategicDetail(PROJECT_ID, 'x', USER_ID)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.enrichedItem.findMany).not.toHaveBeenCalled();
    expect(prisma.insight.findMany).not.toHaveBeenCalled();
    expect(prisma.insight.findFirst).not.toHaveBeenCalled();
  });

  it('liste : filtre catégorie/statut validés, pagination bornée, projet scellé', async () => {
    const { service, prisma } = makeMocks();
    prisma.insight.count.mockResolvedValue(1);
    prisma.insight.findMany.mockResolvedValue([
      {
        id: 'i1', project_id: PROJECT_ID, type: 'STRATEGIC', category: 'THREAT', status: 'PROPOSED',
        origin: 'LLM_VALIDATED_TWO_STAGE', title: 't', description: 'd', confidence: 0,
        evidence_count: 1, source_enriched_item_id: ENRICHED_ID, analysis_version: 1,
        created_at: new Date(), updated_at: new Date(),
        _count: { evidenceLinks: 1, hypothesisEvaluationLinks: 0 },
      },
    ]);
    const res = await service.listStrategic(PROJECT_ID, USER_ID, {
      category: 'THREAT', status: 'PROPOSED', page: 2, limit: 500,
    });
    expect(prisma.insight.findMany.mock.calls[0][0].where).toMatchObject({
      project_id: PROJECT_ID, type: 'STRATEGIC', category: 'THREAT', status: 'PROPOSED',
    });
    expect(prisma.insight.findMany.mock.calls[0][0]).toMatchObject({ skip: 100, take: 100 });
    expect(res.data[0]).toMatchObject({ category: 'THREAT', evidence_links_count: 1, hypothesis_links_count: 0 });
    expect(res.totalPages).toBe(1);

    await expect(service.listStrategic(PROJECT_ID, USER_ID, { category: 'BOGUS' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.listStrategic(PROJECT_ID, USER_ID, { status: 'BOGUS' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('parcours paginé : les enrichissements au-delà du premier lot sont aussi traités', async () => {
    const { service, prisma } = makeMocks();
    const empty = (id: string) => ({
      id, project_id: PROJECT_ID, analysis_version: 1, raw_response: null,
    });
    prisma.enrichedItem.findMany
      .mockResolvedValueOnce([empty('e1'), empty('e2')])
      .mockResolvedValueOnce([empty('e3')]);

    const res = await service.generateProjectInsights(PROJECT_ID, 2);
    expect(res.enriched_scanned).toBe(3);
    expect(res.skipped_no_strategic).toBe(3);
    expect(prisma.enrichedItem.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.enrichedItem.findMany.mock.calls[0][0]).toMatchObject({
      orderBy: [{ enriched_at: 'desc' }, { id: 'desc' }], take: 2,
    });
    expect(prisma.enrichedItem.findMany.mock.calls[0][0].cursor).toBeUndefined();
    expect(prisma.enrichedItem.findMany.mock.calls[1][0]).toMatchObject({
      cursor: { id: 'e2' }, skip: 1, take: 2,
    });
  });

  it('détail : requête scellée au projet, 404 si absent ou autre projet', async () => {
    const { service, prisma } = makeMocks();
    prisma.insight.findFirst.mockResolvedValue(null);
    await expect(service.getStrategicDetail(OTHER_PROJECT_ID, 'i1', USER_ID)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.insight.findFirst.mock.calls[0][0].where).toEqual({
      id: 'i1', project_id: OTHER_PROJECT_ID, type: 'STRATEGIC',
    });
  });
});
