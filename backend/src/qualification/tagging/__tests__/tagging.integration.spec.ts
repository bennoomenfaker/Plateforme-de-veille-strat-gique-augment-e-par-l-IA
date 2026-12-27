import {
  PrismaClient,
  TagDimension,
  TagSource,
  TagTargetType,
} from '../../../../generated/prisma';
import { PrismaService } from '../../../prisma/prisma.service';
import { TaggingService } from '../tagging.service';
import { SYSTEM_TAG_DEFINITIONS } from '../tag-defaults';
import { resolveTestDatabaseUrl } from './test-database-url';

/**
 * T-5.10 — intégration réelle de l'étiquetage et des offsets.
 *
 * Vérifie sur la base **locale** :
 *  - amorçage idempotent des définitions de la convention ;
 *  - résolution valeur/alias → valeur canonique ;
 *  - persistance des `InformationTag` (LLM propose, analyste valide) ;
 *  - isolation multi-projets (service + FK composite de la base) ;
 *  - contraintes CHECK (LLM ne valide pas, ATTACHMENT cohérent, page >= 1) ;
 *  - offsets de preuve cohérents et preuves historiques préservées.
 *
 * Fixtures préfixées par un identifiant unique et supprimées en `afterAll`.
 *
 * R1 : aucune base par défaut. `TEST_DATABASE_URL` est obligatoire et doit
 * désigner une base jetable dédiée aux tests. Sans elle, la suite est sautée
 * (CI sans PostgreSQL) ; si elle est définie mais pointe vers une base de
 * développement ou non dédiée, le garde-fou refuse le démarrage avant toute
 * initialisation Prisma.
 */
const databaseUrl = process.env.TEST_DATABASE_URL?.trim()
  ? resolveTestDatabaseUrl()
  : null;
const describeDatabase = databaseUrl ? describe : describe.skip;

describeDatabase('T-5.10 — étiquetage + offsets (intégration)', () => {
  const runId = `t510-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const projectA = `${runId}-proj-a`;
  const projectB = `${runId}-proj-b`;

  let prisma: PrismaClient;
  let tagging: TaggingService;

  async function seedProject(projectId: string, suffix: string) {
    await prisma.project.create({
      data: {
        id: projectId,
        nom: `T510 projet ${suffix}`,
        keywords: [],
        qualification_config: { auto_exclude: true },
      },
    });
  }

  async function seedEvidence(projectId: string, key: string) {
    return prisma.evidence.create({
      data: {
        enriched_item_id: `${runId}-enriched-${key}`,
        hypothesis_id: `${runId}-hyp-${key}`,
        project_id: projectId,
        claim: `Fait ${key}`,
        quote: `citation ${key}`,
        quote_hash: `${runId}-${key}`,
        verified: true,
      },
    });
  }

  beforeAll(async () => {
    prisma = new PrismaClient({
      datasources: { db: { url: databaseUrl as string } },
    });
    await prisma.$connect();
    tagging = new TaggingService(prisma as unknown as PrismaService);
    await seedProject(projectA, 'A');
    await seedProject(projectB, 'B');
  });

  afterAll(async () => {
    if (!prisma) return;
    for (const projectId of [projectA, projectB]) {
      await prisma.informationTag.deleteMany({ where: { project_id: projectId } });
      await prisma.projectTagDefinition.deleteMany({
        where: { project_id: projectId },
      });
      await prisma.evidence.deleteMany({ where: { project_id: projectId } });
      await prisma.project.deleteMany({ where: { id: projectId } });
    }
    await prisma.$disconnect();
  });

  it('amorce les valeurs de la convention de façon idempotente', async () => {
    const first = await tagging.seedSystemDefinitions(projectA);
    expect(first.total).toBe(SYSTEM_TAG_DEFINITIONS.length);
    expect(first.seeded).toBe(SYSTEM_TAG_DEFINITIONS.length);

    const second = await tagging.seedSystemDefinitions(projectA);
    expect(second.seeded).toBe(0);

    const dimensions = new Set(
      (await tagging.listDefinitions(projectA)).map((d) => d.dimension),
    );
    expect(dimensions.has(TagDimension.NATURE)).toBe(true);
    expect(dimensions.has(TagDimension.REVIEW_STATUS)).toBe(true);
    // La dimension ATTACHMENT n'a pas de valeur fixe.
    expect(dimensions.has(TagDimension.ATTACHMENT)).toBe(false);
  });

  it('isole les définitions par projet', async () => {
    const defsA = await tagging.listDefinitions(projectA);
    const defsB = await tagging.listDefinitions(projectB);
    expect(defsA.length).toBeGreaterThan(0);
    expect(defsB).toHaveLength(0);
    expect(defsA.every((d) => d.project_id === projectA)).toBe(true);
  });

  it('persiste des étiquettes valides et résout les alias', async () => {
    const evidence = await seedEvidence(projectA, 'tag1');
    await tagging.upsertDefinition(projectA, {
      dimension: TagDimension.THEME,
      value: 'CONCURRENCE_LOIT',
      aliases: ['concurrence déloyale'],
    });

    const result = await tagging.proposeTags(
      projectA,
      evidence.id,
      [
        {
          dimension: TagDimension.NATURE,
          tagValue: 'INFORMATION',
          source: TagSource.LLM,
          confidence: 0.9,
        },
        {
          dimension: TagDimension.REVIEW_STATUS,
          tagValue: 'A_CONFIRMER',
          source: TagSource.LLM,
        },
        {
          dimension: TagDimension.THEME,
          tagValue: 'Concurrence  Déloyale',
          source: TagSource.LLM,
          confidence: 0.7,
        },
        {
          dimension: TagDimension.ATTACHMENT,
          tagValue: 'Axe concurrentiel',
          targetType: TagTargetType.AXE,
          targetId: `${runId}-axe-1`,
          source: TagSource.LLM,
        },
      ],
      { requireDefinition: false },
    );

    expect(result.rejected).toHaveLength(0);
    expect(result.applied).toHaveLength(4);

    const rows = await tagging.listTags(projectA, evidence.id);
    expect(rows).toHaveLength(4);

    const theme = rows.find((r) => r.dimension === TagDimension.THEME)!;
    // L'alias a été résolu vers la valeur canonique de la définition.
    expect(theme.tag_value).toBe('CONCURRENCE_LOIT');
    expect(theme.definition_id).toBeTruthy();
    // P1-01 : la proposition automatique écrit RULE et ne valide jamais.
    // (Les `source: TagSource.LLM` du corps sont ignorés par le service.)
    expect(rows.every((r) => r.source === 'RULE' && r.validated === false)).toBe(
      true,
    );

    const attachment = rows.find(
      (r) => r.dimension === TagDimension.ATTACHMENT,
    )!;
    expect(attachment.target_type).toBe(TagTargetType.AXE);
    expect(attachment.target_id).toBe(`${runId}-axe-1`);
  });

  it('refuse une valeur hors définitions quand requireDefinition est vrai', async () => {
    const evidence = await seedEvidence(projectA, 'tag2');
    const result = await tagging.proposeTags(
      projectA,
      evidence.id,
      [
        {
          dimension: TagDimension.THEME,
          tagValue: 'THEME_INCONNU_DU_PROJET',
          source: TagSource.LLM,
        },
      ],
      { requireDefinition: true },
    );
    expect(result.applied).toHaveLength(0);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0].issues[0].code).toBe('DEFINITION_NOT_FOUND');
  });

  it('interdit au LLM de produire VALIDE (strict rejette le lot)', async () => {
    const evidence = await seedEvidence(projectA, 'tag3');
    await expect(
      tagging.proposeTags(
        projectA,
        evidence.id,
        [
          {
            dimension: TagDimension.REVIEW_STATUS,
            tagValue: 'VALIDE',
            source: TagSource.LLM,
          },
        ],
        { strict: true },
      ),
    ).rejects.toBeTruthy();

    // Rien n'a été écrit.
    expect(await tagging.listTags(projectA, evidence.id)).toHaveLength(0);
  });

  it('valide une étiquette via l’analyste puis protège la validation', async () => {
    const evidence = await seedEvidence(projectA, 'tag4');
    await tagging.proposeTags(projectA, evidence.id, [
      {
        dimension: TagDimension.REVIEW_STATUS,
        tagValue: 'A_CONFIRMER',
        source: TagSource.LLM,
      },
    ]);
    const [proposal] = await tagging.listTags(projectA, evidence.id);

    const validated = await tagging.setTagValidation(
      projectA,
      proposal.id,
      true,
    );
    expect(validated.validated).toBe(true);
    // P1-01 : l'étiquette proposée est RULE ; la validation conserve RULE.
    // (La règle « LLM validée → ANALYST » reste dans setTagValidation mais
    // aucun chemin HTTP ne produit plus LLM.)
    expect(validated.source).toBe('RULE');

    const replay = await tagging.proposeTags(projectA, evidence.id, [
      {
        dimension: TagDimension.REVIEW_STATUS,
        tagValue: 'A_CONFIRMER',
        source: TagSource.LLM,
      },
    ]);
    expect(replay.applied).toHaveLength(0);
    expect(replay.skipped).toHaveLength(1);
    const after = await tagging.listTags(projectA, evidence.id);
    expect(after[0].validated).toBe(true);
    expect(after[0].source).toBe('RULE');
  });

  it('isole les étiquettes : une preuve d’un autre projet est refusée', async () => {
    const evidenceA = await seedEvidence(projectA, 'iso1');
    await expect(
      tagging.proposeTags(projectB, evidenceA.id, [
        { dimension: TagDimension.NATURE, tagValue: 'SIGNAL' },
      ]),
    ).rejects.toBeTruthy();
    expect(await tagging.listTags(projectB, evidenceA.id)).toHaveLength(0);
  });

  it('la FK composite empêche un rattachement inter-projets en base', async () => {
    const evidenceA = await seedEvidence(projectA, 'iso2');
    await expect(
      prisma.informationTag.create({
        data: {
          evidence_id: evidenceA.id,
          project_id: projectB,
          dimension: TagDimension.NATURE,
          tag_value: 'SIGNAL',
          source: TagSource.LLM,
        },
      }),
    ).rejects.toBeTruthy();
  });

  it('applique les CHECK métier en base (ATTACHMENT et page >= 1)', async () => {
    const evidence = await seedEvidence(projectA, 'check1');
    // ATTACHMENT sans cible → interdit par CHECK.
    await expect(
      prisma.informationTag.create({
        data: {
          evidence_id: evidence.id,
          project_id: projectA,
          dimension: TagDimension.ATTACHMENT,
          tag_value: 'Axe',
          source: TagSource.LLM,
        },
      }),
    ).rejects.toBeTruthy();

    // page_number = 0 → interdit par CHECK.
    await expect(
      prisma.evidence.update({
        where: { id: evidence.id },
        data: { page_number: 0 },
      }),
    ).rejects.toBeTruthy();
  });

  it('persiste des offsets cohérents et refuse des offsets partiels', async () => {
    const evidence = await seedEvidence(projectA, 'off1');
    const updated = await tagging.setEvidenceOffsets(projectA, evidence.id, {
      paragraphIndex: 2,
      charStart: 120,
      charEnd: 180,
      pageNumber: null,
    });
    expect(updated.paragraph_index).toBe(2);
    expect(updated.char_start).toBe(120);
    expect(updated.char_end).toBe(180);
    expect(updated.page_number).toBeNull();

    await expect(
      tagging.setEvidenceOffsets(projectA, evidence.id, {
        paragraphIndex: 3,
        charStart: 10,
      }),
    ).rejects.toBeTruthy();
  });

  it('laisse les preuves historiques sans offsets (NULL préservé)', async () => {
    const evidence = await seedEvidence(projectA, 'hist1');
    const stored = await prisma.evidence.findUnique({
      where: { id: evidence.id },
    });
    expect(stored!.paragraph_index).toBeNull();
    expect(stored!.char_start).toBeNull();
    expect(stored!.char_end).toBeNull();
    expect(stored!.page_number).toBeNull();
  });

  it('refuse les offsets d’une preuve d’un autre projet', async () => {
    const evidenceA = await seedEvidence(projectA, 'iso3');
    await expect(
      tagging.setEvidenceOffsets(projectB, evidenceA.id, {
        paragraphIndex: 0,
        charStart: 0,
        charEnd: 5,
        pageNumber: null,
      }),
    ).rejects.toBeTruthy();
  });

  it('retire une étiquette manuellement, avec isolation par projet', async () => {
    const evidence = await seedEvidence(projectA, 'del1');
    const proposed = await tagging.proposeTags(projectA, evidence.id, [
      {
        dimension: TagDimension.NATURE,
        tagValue: 'INFORMATION',
        source: TagSource.ANALYST,
      },
    ]);
    const tagId = proposed.applied[0].id;
    expect(await tagging.listTags(projectA, evidence.id)).toHaveLength(1);

    await expect(tagging.deleteTag(projectB, tagId)).rejects.toBeTruthy();
    expect(await tagging.listTags(projectA, evidence.id)).toHaveLength(1);

    const deleted = await tagging.deleteTag(projectA, tagId);
    expect(deleted).toMatchObject({
      deleted: true,
      tag_id: tagId,
      evidence_id: evidence.id,
    });
    expect(await tagging.listTags(projectA, evidence.id)).toHaveLength(0);

    await expect(tagging.deleteTag(projectA, tagId)).rejects.toBeTruthy();
  });
});
