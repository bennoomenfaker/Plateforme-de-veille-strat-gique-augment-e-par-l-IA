/**
 * Tests d'intégration de la persistance stratégique sur PostgreSQL RÉEL.
 *
 * Ignorés sans `STRATEGIC_TEST_DATABASE_URL` (base de TEST ISOLÉE migrée).
 * Aucune base de développement n'est utilisée.
 */
import { createHash, randomUUID } from 'crypto';
import { PrismaClient } from '../../../generated/prisma';
import { StrategicInsightService } from '../strategic-insight.service';

const TEST_DATABASE_URL = process.env.STRATEGIC_TEST_DATABASE_URL;
const describePg = TEST_DATABASE_URL ? describe : describe.skip;

const USER_ID = randomUUID();

function sha(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function rawResponse(opts: {
  factId: string;
  quote: string;
  hypothesisId?: string;
  categories?: Partial<Record<'opportunities' | 'threats' | 'risks' | 'advantages', any[]>>;
}) {
  const hyp = opts.hypothesisId ? [opts.hypothesisId] : [];
  return {
    factual: { citations: [{ factId: opts.factId, quote: opts.quote, polarity: 'NEUTRAL' }] },
    strategic: {
      evidence_sufficient: true,
      opportunities: opts.categories?.opportunities ?? [
        { statement: 'Opportunité A', rationale: 'Raison A', factIds: [opts.factId], hypothesisIds: hyp },
      ],
      threats: opts.categories?.threats ?? [],
      risks: opts.categories?.risks ?? [],
      advantages: opts.categories?.advantages ?? [],
    },
  };
}

describePg('StrategicInsightService — PostgreSQL réel (isolé)', () => {
  let prisma: PrismaClient;
  let service: StrategicInsightService;
  const createdProjectIds: string[] = [];
  const createdEnrichedIds: string[] = [];
  const createdEvidenceIds: string[] = [];

  const orgAccess: any = {
    assertProjectRead: jest.fn().mockResolvedValue(undefined),
    assertProjectWrite: jest.fn().mockResolvedValue(undefined),
  };

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
    await prisma.$connect();
    service = new StrategicInsightService(prisma as any, orgAccess);
  });

  afterAll(async () => {
    // Nettoyage limité aux données créées par ce test.
    if (createdProjectIds.length) {
      await prisma.insightEvidence.deleteMany({ where: { project_id: { in: createdProjectIds } } });
      await prisma.insightHypothesisEvaluation.deleteMany({ where: { project_id: { in: createdProjectIds } } });
      await prisma.insight.deleteMany({ where: { project_id: { in: createdProjectIds } } });
      await prisma.hypothesisEvaluation.deleteMany({ where: { project_id: { in: createdProjectIds } } });
      await prisma.enrichedItem.deleteMany({ where: { project_id: { in: createdProjectIds } } });
      await prisma.evidence.deleteMany({ where: { project_id: { in: createdProjectIds } } });
      await prisma.project.deleteMany({ where: { id: { in: createdProjectIds } } });
    }
    await prisma.$disconnect();
  });

  async function seedProject(name: string) {
    const project = await prisma.project.create({
      data: { nom: name, keywords: [] },
    });
    createdProjectIds.push(project.id);
    return project;
  }

  async function seedEnriched(projectId: string, raw: unknown, version = 1) {
    const enriched = await prisma.enrichedItem.create({
      data: {
        processed_item_id: randomUUID(),
        project_id: projectId,
        analysis_version: version,
        raw_response: raw as any,
      },
    });
    createdEnrichedIds.push(enriched.id);
    return enriched;
  }

  async function seedEvidence(params: {
    projectId: string;
    enrichedId: string;
    hypothesisId: string;
    quote: string;
    version?: number;
  }) {
    const row = await prisma.evidence.create({
      data: {
        project_id: params.projectId,
        enriched_item_id: params.enrichedId,
        hypothesis_id: params.hypothesisId,
        analysis_version: params.version ?? 1,
        claim: 'Fait vérifié',
        quote: params.quote,
        quote_hash: sha(params.quote),
      },
    });
    createdEvidenceIds.push(row.id);
    return row;
  }

  it('persiste les 4 catégories, leurs liens, les relit et reste idempotent', async () => {
    const project = await seedProject(`Strategic E2E ${randomUUID()}`);
    const quote = `Citation preuve ${randomUUID()}`;
    const hyp = `hyp-${randomUUID()}`;
    const enriched = await seedEnriched(
      project.id,
      rawResponse({
        factId: 'f1',
        quote,
        hypothesisId: hyp,
        categories: {
          opportunities: [{ statement: 'Opp', rationale: 'Ropp', factIds: ['f1'], hypothesisIds: [hyp] }],
          threats: [{ statement: 'Thr', rationale: 'Rthr', factIds: ['f1'], hypothesisIds: [] }],
          risks: [{ statement: 'Rsk', rationale: 'Rrsk', factIds: ['f1'], hypothesisIds: [hyp] }],
          advantages: [{ statement: 'Adv', rationale: 'Radv', factIds: ['f1'], hypothesisIds: [] }],
        },
      }),
    );
    await seedEvidence({ projectId: project.id, enrichedId: enriched.id, hypothesisId: hyp, quote });
    await prisma.hypothesisEvaluation.create({
      data: { project_id: project.id, hypothesis_id: hyp, status: 'SUPPORTED' },
    });

    const first = await service.generateForProject(project.id, USER_ID);
    expect(first.created).toBe(4);
    expect(first.evidence_links).toBe(4);
    expect(first.hypothesis_links).toBe(2);

    const rows = await prisma.insight.findMany({
      where: { project_id: project.id, type: 'STRATEGIC' },
      orderBy: { category: 'asc' },
    });
    expect(rows.map((r) => r.category).sort()).toEqual(['ADVANTAGE', 'OPPORTUNITY', 'RISK', 'THREAT']);

    const list = await service.listStrategic(project.id, USER_ID, { category: 'OPPORTUNITY' });
    expect(list.total).toBe(1);
    expect(list.data[0].category).toBe('OPPORTUNITY');
    expect(list.data[0].evidence_links_count).toBe(1);
    expect(list.data[0].hypothesis_links_count).toBe(1);

    const detail = await service.getStrategicDetail(project.id, list.data[0].id, USER_ID);
    expect(detail.evidence).toHaveLength(1);
    expect(detail.evidence[0].quote).toBe(quote);
    expect(detail.hypothesis_evaluations).toHaveLength(1);
    expect(detail.hypothesis_evaluations[0].status).toBe('SUPPORTED');

    // Idempotence : même contenu, aucun doublon.
    const second = await service.generateForProject(project.id, USER_ID);
    expect(second.created).toBe(0);
    expect(second.skipped_existing).toBe(4);
    await expect(
      prisma.insight.count({ where: { project_id: project.id, type: 'STRATEGIC' } }),
    ).resolves.toBe(4);
  });

  it('refuse une conclusion sans preuve persistée et une relation d’hypothèse invalide', async () => {
    const project = await seedProject(`Strategic Reject ${randomUUID()}`);
    const quote = `Citation ${randomUUID()}`;
    const hyp = `hyp-${randomUUID()}`;
    const enriched = await seedEnriched(
      project.id,
      rawResponse({
        factId: 'f1',
        quote,
        hypothesisId: hyp,
        categories: {
          opportunities: [
            { statement: 'Sans preuve', rationale: 'x', factIds: ['inconnu'], hypothesisIds: [] },
            { statement: 'Relation invalide', rationale: 'x', factIds: ['f1'], hypothesisIds: ['hyp-absente'] },
          ],
          threats: [],
          risks: [],
          advantages: [],
        },
      }),
    );
    await seedEvidence({ projectId: project.id, enrichedId: enriched.id, hypothesisId: hyp, quote });

    const res = await service.generateForProject(project.id, USER_ID);
    expect(res.created).toBe(0);
    expect(res.rejected_no_evidence).toBe(1);
    expect(res.rejected_invalid_relation).toBe(1);
    await expect(
      prisma.insight.count({ where: { project_id: project.id, type: 'STRATEGIC' } }),
    ).resolves.toBe(0);
  });

  it('isolation : FK composites refusent un lien inter-projets et la lecture est scellée au projet', async () => {
    const projectA = await seedProject(`Strategic A ${randomUUID()}`);
    const projectB = await seedProject(`Strategic B ${randomUUID()}`);
    const quoteA = `Citation A ${randomUUID()}`;
    const quoteB = `Citation B ${randomUUID()}`;
    const hypA = `hypA-${randomUUID()}`;
    const hypB = `hypB-${randomUUID()}`;

    const enrichedA = await seedEnriched(projectA.id, rawResponse({ factId: 'f1', quote: quoteA, hypothesisId: hypA }));
    await seedEvidence({ projectId: projectA.id, enrichedId: enrichedA.id, hypothesisId: hypA, quote: quoteA });
    await prisma.hypothesisEvaluation.create({ data: { project_id: projectA.id, hypothesis_id: hypA } });

    const enrichedB = await seedEnriched(projectB.id, rawResponse({ factId: 'f1', quote: quoteB, hypothesisId: hypB }));
    const evidenceB = await seedEvidence({ projectId: projectB.id, enrichedId: enrichedB.id, hypothesisId: hypB, quote: quoteB });
    await prisma.hypothesisEvaluation.create({ data: { project_id: projectB.id, hypothesis_id: hypB } });

    const resA = await service.generateForProject(projectA.id, USER_ID);
    expect(resA.created).toBe(1);
    const insightA = await prisma.insight.findFirstOrThrow({
      where: { project_id: projectA.id, type: 'STRATEGIC' },
    });

    // Lien inter-projets refusé par la FK composite (project_id, evidence_id).
    await expect(
      prisma.insightEvidence.create({
        data: { project_id: projectA.id, insight_id: insightA.id, evidence_id: evidenceB.id },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });

    // Lien d'évaluation d'hypothèse d'un autre projet refusé.
    const evalB = await prisma.hypothesisEvaluation.findFirstOrThrow({
      where: { project_id: projectB.id },
    });
    await expect(
      prisma.insightHypothesisEvaluation.create({
        data: { project_id: projectA.id, insight_id: insightA.id, hypothesis_evaluation_id: evalB.id },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });

    // Lecture scellée au projet.
    const listB = await service.listStrategic(projectB.id, USER_ID);
    expect(listB.total).toBe(0);
    await expect(
      service.getStrategicDetail(projectB.id, insightA.id, USER_ID),
    ).rejects.toThrow('introuvable');
  });

  it('rollback : un échec dans la transaction n’écrit aucun insight partiel', async () => {
    const project = await seedProject(`Strategic Rollback ${randomUUID()}`);
    const quote = `Citation RB ${randomUUID()}`;
    const hyp = `hyp-${randomUUID()}`;
    const enriched = await seedEnriched(project.id, rawResponse({ factId: 'f1', quote, hypothesisId: hyp }));
    await seedEvidence({ projectId: project.id, enrichedId: enriched.id, hypothesisId: hyp, quote });
    await prisma.hypothesisEvaluation.create({ data: { project_id: project.id, hypothesis_id: hyp } });

    // Simulation d'échec après création de l'insight : trigger temporaire isolé.
    const fnName = `fail_strategic_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    await prisma.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION "${fnName}"() RETURNS trigger AS $$
      BEGIN
        IF NEW.project_id = '${project.id}' THEN
          RAISE EXCEPTION 'rollback simulate';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
    `);
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER "${fnName}_trg" BEFORE INSERT ON "InsightEvidence"
      FOR EACH ROW EXECUTE FUNCTION "${fnName}"();
    `);
    try {
      await expect(service.generateForProject(project.id, USER_ID)).rejects.toThrow();
    } finally {
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${fnName}_trg" ON "InsightEvidence"`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS "${fnName}"()`);
    }
    await expect(
      prisma.insight.count({ where: { project_id: project.id, type: 'STRATEGIC' } }),
    ).resolves.toBe(0);
  });

  it('traçabilité exacte : seules les preuves des factIds sont liées', async () => {
    const project = await seedProject(`Strategic Trace ${randomUUID()}`);
    const q1 = `Citation 1 ${randomUUID()}`;
    const q2 = `Citation 2 ${randomUUID()}`;
    const q3 = `Citation non citée ${randomUUID()}`;
    const enriched = await seedEnriched(project.id, {
      factual: {
        citations: [
          { factId: 'F1', quote: q1, polarity: 'POSITIVE' },
          { factId: 'F2', quote: q2, polarity: 'NEGATIVE' },
          { factId: 'F3', quote: q3, polarity: 'NEUTRAL' },
        ],
      },
      strategic: {
        evidence_sufficient: true,
        opportunities: [
          { statement: 'Opp F1', rationale: 'r', factIds: ['F1'], hypothesisIds: [] },
          { statement: 'Opp F1+F2', rationale: 'r', factIds: ['F1', 'F2'], hypothesisIds: [] },
        ],
        threats: [],
        risks: [],
        advantages: [],
      },
    });
    const e1 = await seedEvidence({ projectId: project.id, enrichedId: enriched.id, hypothesisId: 'h', quote: q1 });
    const e2 = await seedEvidence({ projectId: project.id, enrichedId: enriched.id, hypothesisId: 'h', quote: q2 });
    await seedEvidence({ projectId: project.id, enrichedId: enriched.id, hypothesisId: 'h', quote: q3 });

    const res = await service.generateForProject(project.id, USER_ID);
    expect(res.created).toBe(2);
    expect(res.evidence_links).toBe(3);

    const list = await service.listStrategic(project.id, USER_ID, { category: 'OPPORTUNITY' });
    const single = list.data.find((row) => row.title === 'Opp F1');
    const double = list.data.find((row) => row.title === 'Opp F1+F2');
    expect(single?.evidence_links_count).toBe(1);
    expect(double?.evidence_links_count).toBe(2);

    const detailDouble = await service.getStrategicDetail(project.id, double!.id, USER_ID);
    expect(detailDouble.evidence.map((e) => e.id).sort()).toEqual([e1.id, e2.id].sort());
    expect(detailDouble.evidence.map((e) => e.quote).sort()).toEqual([q1, q2].sort());
    expect(JSON.stringify(detailDouble.insight.metadata)).toContain('F1');
    expect(JSON.stringify(detailDouble.insight.metadata)).toContain('F2');
  });

  it('une citation sans preuve persistée ou une preuve d’un autre projet est rejetée', async () => {
    const projectA = await seedProject(`Strategic NoEv A ${randomUUID()}`);
    const projectB = await seedProject(`Strategic NoEv B ${randomUUID()}`);
    const quote = `Citation partagée ${randomUUID()}`;
    const enrichedA = await seedEnriched(projectA.id, {
      factual: { citations: [{ factId: 'F1', quote }] },
      strategic: {
        evidence_sufficient: true,
        opportunities: [
          { statement: 'Sans preuve projet A', rationale: 'r', factIds: ['F1'], hypothesisIds: [] },
        ],
        threats: [], risks: [], advantages: [],
      },
    });
    const enrichedB = await seedEnriched(projectB.id, rawResponse({ factId: 'F1', quote }));
    await seedEvidence({ projectId: projectB.id, enrichedId: enrichedB.id, hypothesisId: 'h', quote });

    const resA = await service.generateForProject(projectA.id, USER_ID);
    expect(resA.created).toBe(0);
    expect(resA.rejected_no_evidence).toBe(1);
    expect(resA.enriched_scanned).toBe(1);
    await expect(
      prisma.insight.count({ where: { project_id: projectA.id } }),
    ).resolves.toBe(0);
  });

  it('déduplication concurrente : deux générations simultanées ne créent aucun doublon', async () => {
    const project = await seedProject(`Strategic Concurrency ${randomUUID()}`);
    const quote = `Citation conc ${randomUUID()}`;
    const hyp = `hyp-${randomUUID()}`;
    const enriched = await seedEnriched(
      project.id,
      rawResponse({
        factId: 'F1',
        quote,
        hypothesisId: hyp,
        categories: {
          opportunities: [{ statement: 'Opp C', rationale: 'r', factIds: ['F1'], hypothesisIds: [hyp] }],
          threats: [{ statement: 'Thr C', rationale: 'r', factIds: ['F1'], hypothesisIds: [] }],
          risks: [{ statement: 'Rsk C', rationale: 'r', factIds: ['F1'], hypothesisIds: [hyp] }],
          advantages: [{ statement: 'Adv C', rationale: 'r', factIds: ['F1'], hypothesisIds: [] }],
        },
      }),
    );
    await seedEvidence({ projectId: project.id, enrichedId: enriched.id, hypothesisId: hyp, quote });
    await prisma.hypothesisEvaluation.create({ data: { project_id: project.id, hypothesis_id: hyp, status: 'SUPPORTED' } });

    const [r1, r2] = await Promise.all([
      service.generateForProject(project.id, USER_ID),
      service.generateForProject(project.id, USER_ID),
    ]);
    expect(r1.created + r2.created).toBe(4);
    expect(r1.skipped_existing + r2.skipped_existing).toBe(4);
    const rows = await prisma.insight.findMany({ where: { project_id: project.id, type: 'STRATEGIC' } });
    expect(rows).toHaveLength(4);
    await expect(
      prisma.insightEvidence.count({ where: { project_id: project.id } }),
    ).resolves.toBe(4);
    await expect(
      prisma.insightHypothesisEvaluation.count({ where: { project_id: project.id } }),
    ).resolves.toBe(2);
  });

  it('parcours complet : les enrichissements plus anciens que le lot sont traités', async () => {
    const project = await seedProject(`Strategic Window ${randomUUID()}`);
    for (let i = 0; i < 3; i += 1) {
      const quote = `Citation window ${i} ${randomUUID()}`;
      const hyp = `hyp-w-${randomUUID()}`;
      const enriched = await seedEnriched(
        project.id,
        rawResponse({
          factId: 'F1',
          quote,
          categories: {
            opportunities: [{ statement: `Opp window ${i}`, rationale: 'r', factIds: ['F1'], hypothesisIds: [] }],
            threats: [], risks: [], advantages: [],
          },
        }),
      );
      await seedEvidence({ projectId: project.id, enrichedId: enriched.id, hypothesisId: hyp, quote });
    }

    const first = await service.generateProjectInsights(project.id, 2);
    expect(first.enriched_scanned).toBe(3);
    expect(first.created).toBe(3);

    const second = await service.generateProjectInsights(project.id, 2);
    expect(second.enriched_scanned).toBe(3);
    expect(second.created).toBe(0);
    expect(second.skipped_existing).toBe(3);
    await expect(
      prisma.insight.count({ where: { project_id: project.id, type: 'STRATEGIC' } }),
    ).resolves.toBe(3);
  });
});
