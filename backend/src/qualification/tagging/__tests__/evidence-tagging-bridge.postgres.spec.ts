/**
 * Intégration PostgreSQL ISOLÉE du pont P9 (B2 + B3).
 *
 * Exécution (base jetable migrée par `prisma migrate deploy`, jamais veille_db) :
 *
 *   TEST_DATABASE_URL="postgresql://…/veilleai_test?schema=public" \
 *     npx jest --runInBand --runTestsByPath \
 *     src/qualification/tagging/__tests__/evidence-tagging-bridge.postgres.spec.ts
 *
 * Ignoré sans TEST_DATABASE_URL : aucun repli vers `.env.dev`.
 */
import { createHash, randomUUID } from 'crypto';
import { PrismaClient, TagDimension, TagSource } from '../../../../generated/prisma';
import { EvidenceTaggingBridgeService } from '../evidence-tagging-bridge.service';
import { TaggingService } from '../tagging.service';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const describePg = TEST_DATABASE_URL ? describe : describe.skip;

describePg('Pont P9 (B2/B3) — PostgreSQL isolé', () => {
  const runId = `p9-bridge-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let prisma: PrismaClient;
  let service: TaggingService;
  let bridge: EvidenceTaggingBridgeService;
  let projectId: string;
  let evidenceId: string;

  async function createEvidence(key: string, overrides: Record<string, any> = {}) {
    const raw = await prisma.rawItem.create({
      data: {
        project_id: projectId,
        collection_plan_id: randomUUID(),
        source_type: 'TEST',
        title: `Document P9 ${key}`,
        hash: `${runId}-${key}`,
      },
    });
    const item = await prisma.processedItem.create({
      data: {
        raw_item_id: raw.id,
        project_id: projectId,
        title: `Document P9 ${key}`,
        content_clean: 'Texte vérifiable pour la preuve P9.',
        content_excerpt: 'Texte vérifiable pour la preuve P9.',
      },
    });
    const enriched = await prisma.enrichedItem.create({
      data: {
        processed_item_id: item.id,
        project_id: projectId,
        analysis_version: 1,
      },
    });
    const quote = `citation exacte ${key}`;
    return prisma.evidence.create({
      data: {
        enriched_item_id: enriched.id,
        hypothesis_id: `${runId}-hyp`,
        project_id: projectId,
        analysis_version: 1,
        claim: `Fait ${key}`,
        quote,
        quote_hash: createHash('sha256').update(quote).digest('hex'),
        polarity: 'NEUTRAL',
        reliability_grade: 'A',
        weight: 0.8,
        reliability: 0.8,
        relevance: 1,
        verified: true,
        is_official: true,
        source_category: 'OFFICIAL',
        paragraph_index: 0,
        char_start: 0,
        char_end: quote.length,
        ...overrides,
      },
    });
  }

  beforeAll(async () => {
    prisma = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });
    await prisma.$connect();
    service = new TaggingService(prisma as any);
    bridge = new EvidenceTaggingBridgeService(prisma as any, service);
    projectId = `${runId}-project`;
    await prisma.project.create({
      data: {
        id: projectId,
        nom: 'Projet P9 isolé',
        keywords: [],
      },
    });
    const evidence = await createEvidence('initial');
    evidenceId = evidence.id;
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.informationTag.deleteMany({ where: { project_id: projectId } });
    await prisma.projectTagDefinition.deleteMany({ where: { project_id: projectId } });
    await prisma.evidence.deleteMany({ where: { project_id: projectId } });
    await prisma.enrichedItem.deleteMany({ where: { project_id: projectId } });
    await prisma.processedItem.deleteMany({ where: { project_id: projectId } });
    await prisma.rawItem.deleteMany({ where: { project_id: projectId } });
    await prisma.project.deleteMany({ where: { id: projectId } });
    await prisma.$disconnect();
  });

  it('amorce les définitions et propose des tags RULE non validés', async () => {
    const result = await bridge.tagPersistedEvidence(projectId, [evidenceId]);
    expect(result.evidences).toBe(1);
    expect(result.proposed).toBe(3);
    expect(result.applied).toBe(3);
    expect(result.failed).toBe(0);

    const tags = await service.listTags(projectId, evidenceId);
    expect(tags).toHaveLength(3);
    expect(tags.every((t) => t.source === TagSource.RULE && !t.validated)).toBe(true);
    expect(tags.every((t) => t.definition_id !== null)).toBe(true);
    expect(tags.some((t) => t.dimension === TagDimension.ATTACHMENT)).toBe(false);
  });

  it('est idempotent au rejeu : aucun doublon, aucune écriture', async () => {
    const before = await service.listTags(projectId, evidenceId);
    const replay = await bridge.tagPersistedEvidence(projectId, [evidenceId]);
    const after = await service.listTags(projectId, evidenceId);

    expect(replay.proposed).toBe(0);
    expect(replay.skipped).toBe(3);
    expect(after.map((t) => t.id).sort()).toEqual(before.map((t) => t.id).sort());
  });

  it('protège une validation analyste contre un rejeu du pont P9', async () => {
    const tags = await service.listTags(projectId, evidenceId);
    const target = tags.find((t) => t.dimension === TagDimension.REVIEW_STATUS)!;
    const validated = await service.setTagValidation(projectId, target.id, true);
    expect(validated.validated).toBe(true);

    await bridge.tagPersistedEvidence(projectId, [evidenceId]);
    const after = await service.listTags(projectId, evidenceId);
    const same = after.find((t) => t.id === target.id)!;
    expect(same.id).toBe(target.id);
    expect(same.source).toBe(validated.source);
    expect(same.validated).toBe(true);
    expect(after).toHaveLength(3);
  });

  it('laisse Evidence et ses poids inchangés (aucune altération QCV)', async () => {
    const evidence = await prisma.evidence.findUnique({ where: { id: evidenceId } });
    expect(evidence?.weight).toBe(0.8);
    expect(evidence?.reliability).toBe(0.8);
    expect(evidence?.relevance).toBe(1);
    expect(evidence?.verified).toBe(true);
  });
});
