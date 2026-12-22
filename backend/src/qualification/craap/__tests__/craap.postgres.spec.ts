/**
 * Tests d'intégration CRAAP V1 sur une base PostgreSQL RÉELLE.
 *
 * Ces tests ne remplacent pas les tests unitaires : ils vérifient les
 * contraintes et les transactions que les mocks Prisma ne peuvent pas prouver
 * (CHECK C4, FK composites, unicité d'empreinte, verrou advisory, atomicité de
 * CORRECTED, résolution A → B → C, persistance du snapshot V2).
 *
 * Ils sont IGNORÉS par défaut afin de ne pas dépendre d'une base en CI.
 * Exécution :
 *
 *   CRAAP_TEST_DATABASE_URL="postgresql://…/veille_craap_test?schema=public" \
 *     npx jest --runInBand --runTestsByPath \
 *     src/qualification/craap/__tests__/craap.postgres.spec.ts
 *
 * La base cible doit être une base de TEST ISOLÉE, migrée par
 * `prisma migrate deploy`. Aucune donnée de développement n'y est lue ni écrite.
 */
import { randomUUID } from 'crypto';
import { PrismaClient } from '../../../../generated/prisma';
import { OrgAccessService } from '../../../common/org-access.service';
import { CraapService } from '../craap.service';

const TEST_DATABASE_URL = process.env.CRAAP_TEST_DATABASE_URL;
const describePg = TEST_DATABASE_URL ? describe : describe.skip;

const OWNER_ID = randomUUID();
const MANAGER_ID = randomUUID();
const READER_ID = randomUUID();
const TEAM_ID = randomUUID();
const ORG_ID = randomUUID();

function dim(status: 'KNOWN' | 'UNKNOWN' | 'NOT_APPLICABLE', score: number | null) {
  return {
    status,
    score,
    rationale: `Justification ${status}`,
    origin: 'RULE' as const,
  };
}

function evaluationPayload(
  projectId: string,
  processedItemId: string,
  qualificationId: string | null,
  overrides: Record<string, unknown> = {},
) {
  return {
    projectId,
    processedItemId,
    qualificationId,
    currency: dim('UNKNOWN', null),
    relevance: dim('KNOWN', 2),
    authority: dim('NOT_APPLICABLE', null),
    accuracy: dim('UNKNOWN', null),
    purpose: dim('UNKNOWN', null),
    rulesetVersion: 'craap-v1-test',
    unknowns: ['auteur inconnu'],
    limitations: ['contenu partiel'],
    ...overrides,
  };
}

function baseRow(
  projectId: string,
  processedItemId: string,
  qualificationId: string | null,
  overrides: Record<string, unknown> = {},
) {
  return {
    project_id: projectId,
    processed_item_id: processedItemId,
    qualification_id: qualificationId,
    currency_status: 'UNKNOWN' as const,
    currency_score: null,
    currency_rationale: 'devise inconnue',
    currency_origin: 'RULE' as const,
    relevance_status: 'KNOWN' as const,
    relevance_score: 2,
    relevance_rationale: 'pertinent',
    relevance_origin: 'RULE' as const,
    authority_status: 'UNKNOWN' as const,
    authority_score: null,
    authority_rationale: 'auteur inconnu',
    authority_origin: 'RULE' as const,
    accuracy_status: 'UNKNOWN' as const,
    accuracy_score: null,
    accuracy_rationale: 'non vérifié',
    accuracy_origin: 'RULE' as const,
    purpose_status: 'UNKNOWN' as const,
    purpose_score: null,
    purpose_rationale: 'finalité inconnue',
    purpose_origin: 'RULE' as const,
    origin: 'PROPOSED_RULE' as const,
    input_fingerprint: `test-fingerprint-${randomUUID()}`,
    ruleset_version: 'craap-v1-test',
    ...overrides,
  };
}

/** Attend un rejet Prisma/PostgreSQL dont le code ou le message correspond. */
async function expectDbError(promise: Promise<unknown>, pattern: RegExp) {
  let error: any = null;
  try {
    await promise;
  } catch (caught) {
    error = caught;
  }
  expect(error).not.toBeNull();
  const message = `${error?.code ?? ''} ${error?.message ?? ''}`;
  expect(message).toMatch(pattern);
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describePg('CRAAP V1 — intégration PostgreSQL réelle', () => {
  let prisma: PrismaClient;
  let lockClient: PrismaClient;
  let service: CraapService;
  let projectId: string;
  let otherProjectId: string;
  const createdProjects: string[] = [];
  const createdUsers: string[] = [];

  jest.setTimeout(60_000);

  beforeAll(async () => {
    prisma = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });
    lockClient = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });
    service = new CraapService(
      prisma as any,
      new OrgAccessService(prisma as any),
    );

    await prisma.user.createMany({
      data: [
        {
          id: OWNER_ID,
          nom: 'Propriétaire CRAAP test',
          email: `craap-owner-${OWNER_ID}@test.local`,
          mot_de_passe: 'x',
          type_utilisateur: 'INDIVIDUEL',
        },
        {
          id: MANAGER_ID,
          nom: 'Manager CRAAP test',
          email: `craap-manager-${MANAGER_ID}@test.local`,
          mot_de_passe: 'x',
          type_utilisateur: 'ORGANISATION',
        },
        {
          id: READER_ID,
          nom: 'Lecteur CRAAP test',
          email: `craap-reader-${READER_ID}@test.local`,
          mot_de_passe: 'x',
          type_utilisateur: 'ORGANISATION',
        },
        {
          id: TEAM_ID,
          nom: 'Équipe CRAAP test',
          email: `craap-team-${TEAM_ID}@test.local`,
          mot_de_passe: 'x',
          type_utilisateur: 'ORGANISATION',
        },
      ],
    });
    createdUsers.push(OWNER_ID, MANAGER_ID, READER_ID, TEAM_ID);

    await prisma.organisation.create({
      data: {
        id: ORG_ID,
        nom: `Org CRAAP test ${ORG_ID}`,
        owner_id: OWNER_ID,
        members: {
          create: [
            { user_id: OWNER_ID, role: 'PROPRIETAIRE' },
            { user_id: MANAGER_ID, role: 'MANAGER' },
            { user_id: READER_ID, role: 'LECTEUR' },
            { user_id: TEAM_ID, role: 'EQUIPE_VEILLE' },
          ],
        },
      },
    });

    const project = await prisma.project.create({
      data: {
        nom: 'Projet CRAAP test',
        keywords: [],
        monitoring_type: 'REGULATORY_LEGAL',
        organisation_id: ORG_ID,
        owner_user_id: OWNER_ID,
      },
    });
    projectId = project.id;
    createdProjects.push(projectId);

    const other = await prisma.project.create({
      data: {
        nom: 'Projet CRAAP test bis',
        keywords: [],
        monitoring_type: 'SCIENTIFIC',
        organisation_id: ORG_ID,
        owner_user_id: OWNER_ID,
      },
    });
    otherProjectId = other.id;
    createdProjects.push(otherProjectId);
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.craapEvaluationReview.deleteMany({
        where: { project_id: { in: createdProjects } },
      });
      await prisma.craapEvaluation.deleteMany({
        where: { project_id: { in: createdProjects } },
      });
      await prisma.documentQualification.deleteMany({
        where: { project_id: { in: createdProjects } },
      });
      await prisma.processedItem.deleteMany({
        where: { project_id: { in: createdProjects } },
      });
      await prisma.rawItem.deleteMany({
        where: { project_id: { in: createdProjects } },
      });
      await prisma.project.deleteMany({ where: { id: { in: createdProjects } } });
      await prisma.membreOrganisation.deleteMany({
        where: { organisation_id: ORG_ID },
      });
      await prisma.organisation.deleteMany({ where: { id: ORG_ID } });
      await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
    }
    await prisma?.$disconnect();
    await lockClient?.$disconnect();
  });

  async function createItem(
    project: string,
    options: { publishedAt?: Date | null; content?: string } = {},
  ) {
    const raw = await prisma.rawItem.create({
      data: {
        project_id: project,
        collection_plan_id: randomUUID(),
        source_type: 'TEST',
        title: 'Document CRAAP test',
        hash: `test-hash-${randomUUID()}`,
        published_at: options.publishedAt ?? new Date('2026-12-01T00:00:00Z'),
      },
    });
    const item = await prisma.processedItem.create({
      data: {
        raw_item_id: raw.id,
        project_id: project,
        title: 'Document CRAAP test',
        content_clean: options.content ?? 'Contenu de référence pour les ancrages CRAAP.',
        content_excerpt: options.content ?? 'Contenu de référence pour les ancrages CRAAP.',
        published_at: options.publishedAt ?? new Date('2026-12-01T00:00:00Z'),
      },
    });
    return item;
  }

  async function createQualification(
    project: string,
    itemId: string,
    options: { supersedesId?: string; decision?: 'KEEP' | 'REVIEW' | 'EXCLUDE' } = {},
  ) {
    return prisma.documentQualification.create({
      data: {
        project_id: project,
        processed_item_id: itemId,
        decision: options.decision ?? 'KEEP',
        config_hash: `config-${randomUUID()}`,
        config_snapshot: { source: 'test' },
        reasons: { note: 'test' },
        supersedes_id: options.supersedesId ?? null,
      },
    });
  }

  describe('structure et migration', () => {
    it('expose config_snapshot_v2 en jsonb et conserve config_snapshot', async () => {
      const columns = await prisma.$queryRawUnsafe<{ column_name: string }[]>(
        `SELECT column_name FROM information_schema.columns
         WHERE table_name = 'CraapEvaluation'
           AND column_name IN ('config_snapshot', 'config_snapshot_v2')
         ORDER BY column_name`,
      );
      expect(columns.map((c) => c.column_name)).toEqual([
        'config_snapshot',
        'config_snapshot_v2',
      ]);
    });

    it('présente le CHECK C4, la FK composite et l’unicité d’empreinte', async () => {
      const constraints = await prisma.$queryRawUnsafe<{ conname: string }[]>(
        `SELECT conname FROM pg_constraint WHERE conrelid = '"CraapEvaluation"'::regclass`,
      );
      const names = constraints.map((c) => c.conname);
      expect(names).toContain('CraapEvaluation_relevance_known_requires_qualification');
      expect(names).toContain('CraapEvaluation_project_item_qualification_fkey');

      const indexes = await prisma.$queryRawUnsafe<{ indexname: string }[]>(
        `SELECT indexname FROM pg_indexes WHERE tablename = 'CraapEvaluation'`,
      );
      expect(indexes.map((i) => i.indexname)).toContain(
        'CraapEvaluation_project_item_fingerprint_key',
      );
    });
  });

  describe('contraintes de base', () => {
    it('refuse en base une pertinence KNOWN sans qualification (CHECK C4)', async () => {
      const item = await createItem(projectId);
      await expectDbError(
        prisma.craapEvaluation.create({
          data: baseRow(projectId, item.id, null),
        }),
        /relevance_known_requires_qualification/,
      );
    });

    it('refuse une qualification d’un autre document (FK composite)', async () => {
      const item = await createItem(projectId);
      const otherItem = await createItem(projectId);
      const otherQualification = await createQualification(projectId, otherItem.id);
      await expectDbError(
        prisma.craapEvaluation.create({
          data: baseRow(projectId, item.id, otherQualification.id),
        }),
        /P2003|foreign key|violates/i,
      );
    });

    it('refuse un score non conforme au statut (CHECK statut/score)', async () => {
      const item = await createItem(projectId);
      const qualification = await createQualification(projectId, item.id);
      await expectDbError(
        prisma.craapEvaluation.create({
          data: baseRow(projectId, item.id, qualification.id, {
            relevance_status: 'UNKNOWN',
            relevance_score: 1,
          }) as any,
        }),
        /relevance_status_score_chk/,
      );
    });

    it('refuse deux évaluations de même empreinte (unicité)', async () => {
      const item = await createItem(projectId);
      const qualification = await createQualification(projectId, item.id);
      const fingerprint = `dup-${randomUUID()}`;
      await prisma.craapEvaluation.create({
        data: baseRow(projectId, item.id, qualification.id, { input_fingerprint: fingerprint }),
      });
      await expectDbError(
        prisma.craapEvaluation.create({
          data: baseRow(projectId, item.id, qualification.id, { input_fingerprint: fingerprint }),
        }),
        /P2002|unique/i,
      );
    });
  });

  describe('service CRAAP sur PostgreSQL', () => {
    it('persiste le snapshot V2 côté serveur sans écrire config_snapshot', async () => {
      const item = await createItem(projectId);
      const qualification = await createQualification(projectId, item.id);

      const result = await service.createEvaluation(
        evaluationPayload(projectId, item.id, qualification.id),
        OWNER_ID,
      );
      expect(result.created).toBe(true);

      const row: any = result.evaluation;
      expect(row.config_snapshot_v2).not.toBeNull();
      expect(row.config_snapshot).toBeNull();
      expect(row.input_fingerprint).toMatch(/^rule:sha256:[0-9a-f]{64}$/);
      expect(row.origin).toBe('PROPOSED_RULE');
      expect(row.config_snapshot_v2.snapshot_version).toBe(1);
      expect(row.config_snapshot_v2.input_fingerprint).toBe(row.input_fingerprint);
      expect(row.config_snapshot_v2.origin).toBe('PROPOSED_RULE');

      const persisted: any = await prisma.craapEvaluation.findUnique({
        where: { id: row.id },
      });
      expect(persisted.config_snapshot_v2).toEqual(row.config_snapshot_v2);
      expect(persisted.config_snapshot).toBeNull();
    });

    it('est idempotent pour un même payload (aucune seconde ligne)', async () => {
      const item = await createItem(projectId);
      const qualification = await createQualification(projectId, item.id);
      const payload = evaluationPayload(projectId, item.id, qualification.id);

      const first = await service.createEvaluation(payload, OWNER_ID);
      const second = await service.createEvaluation(payload, OWNER_ID);
      expect(first.created).toBe(true);
      expect(second.created).toBe(false);
      const count = await prisma.craapEvaluation.count({
        where: { project_id: projectId, processed_item_id: item.id },
      });
      expect(count).toBe(1);
    });

    it('sérialise deux créations concurrentes (verrou advisory + unicité)', async () => {
      const item = await createItem(projectId);
      const qualification = await createQualification(projectId, item.id);
      const payload = evaluationPayload(projectId, item.id, qualification.id);

      const [a, b] = await Promise.all([
        service.createEvaluation(payload, OWNER_ID),
        service.createEvaluation(payload, OWNER_ID),
      ]);
      expect([a.created, b.created].filter(Boolean)).toHaveLength(1);
      const count = await prisma.craapEvaluation.count({
        where: { project_id: projectId, processed_item_id: item.id },
      });
      expect(count).toBe(1);
    });

    it('bloque la création tant que le verrou advisory est tenu', async () => {
      const item = await createItem(projectId);
      const qualification = await createQualification(projectId, item.id);
      const payload = evaluationPayload(projectId, item.id, qualification.id);
      const lockKey = `qualification:${projectId}:${item.id}`;

      let releaseLock!: () => void;
      const release = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      let acquired!: () => void;
      const lockHeld = new Promise<void>((resolve) => {
        acquired = resolve;
      });

      const holder = lockClient.$transaction(
        async (tx: any) => {
          await tx.$executeRawUnsafe(
            `SELECT pg_advisory_xact_lock(hashtext('${lockKey}'))`,
          );
          acquired();
          await release;
        },
        { timeout: 20_000 },
      );
      await lockHeld;

      const pending = service.createEvaluation(payload, OWNER_ID);
      const outcome = await Promise.race([
        pending.then(() => 'created'),
        delay(500).then(() => 'blocked'),
      ]);
      expect(outcome).toBe('blocked');

      releaseLock();
      await holder;
      const result = await pending;
      expect(result.created).toBe(true);
    });

    it('refuse une qualification remplacée (409)', async () => {
      const item = await createItem(projectId);
      const first = await createQualification(projectId, item.id);
      await createQualification(projectId, item.id, { supersedesId: first.id });

      await expect(
        service.createEvaluation(
          evaluationPayload(projectId, item.id, first.id),
          OWNER_ID,
        ),
      ).rejects.toMatchObject({ status: 409 });
    });

    it('conserve la pertinence historique après requalification (D18)', async () => {
      const item = await createItem(projectId);
      const qualification = await createQualification(projectId, item.id);
      const result: any = await service.createEvaluation(
        evaluationPayload(projectId, item.id, qualification.id),
        OWNER_ID,
      );

      await createQualification(projectId, item.id, { supersedesId: qualification.id });

      const row: any = await prisma.craapEvaluation.findUnique({
        where: { id: result.evaluation.id },
      });
      expect(row.qualification_id).toBe(qualification.id);
      expect(row.relevance_status).toBe('KNOWN');
      expect(row.relevance_score).toBe(2);
    });

    it('vérifie les ancrages contre le contenu réel', async () => {
      const item = await createItem(projectId, {
        content: 'Le texte contient cette phrase exacte.',
      });
      const qualification = await createQualification(projectId, item.id);

      const valid: any = await service.createEvaluation(
        evaluationPayload(projectId, item.id, qualification.id, {
          accuracy: {
            ...dim('KNOWN', 1),
            anchors: [{ field: 'content_clean', quote: 'cette phrase exacte' }],
          },
        }),
        OWNER_ID,
      );
      expect(valid.evaluation.accuracy_anchors[0].verificationStatus).toBe('VERIFIED');

      // Document distinct : l'empreinte est identique pour une même entrée, un
      // payload différent sur la même empreinte donne volontairement 409.
      const invalidItem = await createItem(projectId);
      const invalidQualification = await createQualification(projectId, invalidItem.id);
      await expect(
        service.createEvaluation(
          evaluationPayload(projectId, invalidItem.id, invalidQualification.id, {
            accuracy: {
              ...dim('KNOWN', 2),
              anchors: [{ field: 'content_clean', quote: 'citation inventée' }],
            },
          }),
          OWNER_ID,
        ),
      ).rejects.toMatchObject({ status: 400 });
    });

    it('applique les permissions : LECTEUR refuse en écriture, EQUIPE_VEILLE ne valide pas', async () => {
      const item = await createItem(projectId);
      const qualification = await createQualification(projectId, item.id);

      await expect(
        service.createEvaluation(
          evaluationPayload(projectId, item.id, qualification.id),
          READER_ID,
        ),
      ).rejects.toMatchObject({ status: 403 });

      const created: any = await service.createEvaluation(
        evaluationPayload(projectId, item.id, qualification.id),
        OWNER_ID,
      );
      await expect(
        service.createReview(
          {
            projectId,
            processedItemId: item.id,
            craapEvaluationId: created.evaluation.id,
            action: 'VALIDATED',
            idempotencyKey: `team-${randomUUID()}`,
          },
          TEAM_ID,
        ),
      ).rejects.toMatchObject({ status: 403 });

      const validated = await service.createReview(
        {
          projectId,
          processedItemId: item.id,
          craapEvaluationId: created.evaluation.id,
          action: 'VALIDATED',
          idempotencyKey: `manager-${randomUUID()}`,
        },
        MANAGER_ID,
      );
      expect(validated.created).toBe(true);
    });
  });

  describe('liste paginée P0.2', () => {
    /** Parcourt toutes les pages : la pagination doit couvrir l'ensemble. */
    async function collectAll(
      filters: { state?: any; monitoringType?: any } = {},
      limit = 2,
    ) {
      const rows: any[] = [];
      let page = 1;
      let totalPages = 1;
      let total = 0;
      let counts: any = null;
      do {
        const result = await service.listProjectEvaluations(projectId, READER_ID, {
          ...filters,
          page,
          limit,
        });
        rows.push(...result.data);
        totalPages = result.totalPages;
        total = result.total;
        counts = result.counts;
        page += 1;
      } while (page <= totalPages && page <= 50);
      return { rows, total, counts };
    }

    async function createEvaluatedItem() {
      const item = await createItem(projectId);
      const qualification = await createQualification(projectId, item.id);
      const created: any = await service.createEvaluation(
        evaluationPayload(projectId, item.id, qualification.id),
        OWNER_ID,
      );
      return { item, evaluationId: created.evaluation.id as string };
    }

    it('pagine côté serveur sans doublon et exclut les documents non évalués', async () => {
      const a = await createEvaluatedItem();
      const b = await createEvaluatedItem();
      const c = await createEvaluatedItem();
      const withoutEvaluation = await createItem(projectId);

      const { rows, total } = await collectAll({}, 2);
      const ids = rows.map((row) => row.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids).toContain(a.item.id);
      expect(ids).toContain(b.item.id);
      expect(ids).toContain(c.item.id);
      expect(ids).not.toContain(withoutEvaluation.id);
      expect(rows.length).toBe(total);
      expect(rows.length).toBeGreaterThanOrEqual(3);

      // Chaque ligne porte l'évaluation la plus récente du document.
      const rowA = rows.find((row) => row.id === a.item.id);
      expect(rowA.evaluation_id).toBe(a.evaluationId);
      expect(rowA.effective_state).toBe('NO_REVIEWS');
      expect(rowA.monitoring_type).toBe('REGULATORY_LEGAL');
      expect(rowA.evaluated_at).toBeInstanceOf(Date);
    });

    it('filtre par état et calcule les compteurs sur tous les documents évalués', async () => {
      const validated = await createEvaluatedItem();
      const rejected = await createEvaluatedItem();

      await service.createReview(
        {
          projectId,
          processedItemId: validated.item.id,
          craapEvaluationId: validated.evaluationId,
          action: 'VALIDATED',
          idempotencyKey: `p02-valid-${randomUUID()}`,
        },
        MANAGER_ID,
      );
      await service.createReview(
        {
          projectId,
          processedItemId: rejected.item.id,
          craapEvaluationId: rejected.evaluationId,
          action: 'REJECTED',
          comment: 'Source non fiable',
          idempotencyKey: `p02-reject-${randomUUID()}`,
        },
        MANAGER_ID,
      );

      const all = await service.listProjectEvaluations(projectId, READER_ID, {
        page: 1,
        limit: 5,
      });
      const stateSum =
        all.counts.NO_REVIEWS +
        all.counts.VALIDATED +
        all.counts.REJECTED +
        all.counts.CORRECTED;
      expect(stateSum).toBe(all.total);
      expect(all.counts.VALIDATED).toBeGreaterThanOrEqual(1);
      expect(all.counts.REJECTED).toBeGreaterThanOrEqual(1);

      const filtered = await service.listProjectEvaluations(projectId, READER_ID, {
        page: 1,
        limit: 50,
        state: 'VALIDATED',
      });
      expect(filtered.total).toBe(filtered.counts.VALIDATED);
      expect(filtered.data.every((row) => row.effective_state === 'VALIDATED')).toBe(
        true,
      );
      // Les compteurs ne sont pas restreints au filtre d'état.
      expect(filtered.counts.REJECTED).toBe(all.counts.REJECTED);
      expect(filtered.counts.NO_REVIEWS).toBe(all.counts.NO_REVIEWS);
    });

    it('expose la dernière review comme état effectif (REJECTED après VALIDATED)', async () => {
      const target = await createEvaluatedItem();
      await service.createReview(
        {
          projectId,
          processedItemId: target.item.id,
          craapEvaluationId: target.evaluationId,
          action: 'VALIDATED',
          idempotencyKey: `p02-v1-${randomUUID()}`,
        },
        MANAGER_ID,
      );
      await service.createReview(
        {
          projectId,
          processedItemId: target.item.id,
          craapEvaluationId: target.evaluationId,
          action: 'REJECTED',
          comment: 'Finalement rejeté',
          idempotencyKey: `p02-r2-${randomUUID()}`,
        },
        MANAGER_ID,
      );

      const result = await service.listProjectEvaluations(projectId, READER_ID, {
        page: 1,
        limit: 50,
        state: 'REJECTED',
      });
      const row = result.data.find((entry) => entry.id === target.item.id);
      expect(row).toBeDefined();
      expect(row?.effective_state).toBe('REJECTED');
    });

    it('isole le périmètre du projet', async () => {
      const otherItem = await createItem(otherProjectId);
      const otherQualification = await createQualification(
        otherProjectId,
        otherItem.id,
      );
      const otherCreated: any = await service.createEvaluation(
        evaluationPayload(otherProjectId, otherItem.id, otherQualification.id),
        OWNER_ID,
      );

      const otherList = await service.listProjectEvaluations(
        otherProjectId,
        READER_ID,
        { page: 1, limit: 20 },
      );
      expect(otherList.total).toBe(1);
      expect(otherList.data[0].id).toBe(otherItem.id);
      expect(otherList.data[0].monitoring_type).toBe('SCIENTIFIC');

      const list = await service.listProjectEvaluations(projectId, READER_ID, {
        page: 1,
        limit: 100,
      });
      const ids = list.data.map((row) => row.id);
      expect(ids).not.toContain(otherItem.id);
      expect(ids).not.toContain(otherCreated.evaluation.id);
    });

    it('autorise la lecture à un LECTEUR et refuse un non-membre (403)', async () => {
      const list = await service.listProjectEvaluations(projectId, READER_ID, {});
      expect(Array.isArray(list.data)).toBe(true);

      await expect(
        service.listProjectEvaluations(projectId, randomUUID(), {}),
      ).rejects.toMatchObject({ status: 403 });
    });

    it('normalise page/limit et neutralise un type de veille incohérent', async () => {
      const fallback = await service.listProjectEvaluations(projectId, READER_ID, {
        page: 0,
        limit: 0,
      });
      expect(fallback.page).toBe(1);
      expect(fallback.limit).toBe(20);

      const capped = await service.listProjectEvaluations(projectId, READER_ID, {
        page: 1,
        limit: 500,
      });
      expect(capped.limit).toBe(100);

      const mismatch = await service.listProjectEvaluations(projectId, READER_ID, {
        page: 1,
        limit: 20,
        monitoringType: 'SCIENTIFIC' as any,
      });
      expect(mismatch.total).toBe(0);
      expect(mismatch.data).toHaveLength(0);
      expect(mismatch.totalPages).toBe(0);
      expect(mismatch.counts.VALIDATED).toBe(0);

      const match = await service.listProjectEvaluations(projectId, READER_ID, {
        page: 1,
        limit: 5,
        monitoringType: 'REGULATORY_LEGAL' as any,
      });
      const reference = await service.listProjectEvaluations(projectId, READER_ID, {
        page: 1,
        limit: 5,
      });
      expect(match.total).toBe(reference.total);
    });
  });

  describe('chaîne de corrections A → B → C', () => {
    it('résout l’évaluation effective terminale et bloque les reviews sur A', async () => {
      const item = await createItem(projectId);
      const qualification = await createQualification(projectId, item.id);
      const a: any = await service.createEvaluation(
        evaluationPayload(projectId, item.id, qualification.id),
        OWNER_ID,
      );

      const correctedPayload = (extra: Record<string, unknown>) =>
        evaluationPayload(projectId, item.id, qualification.id, {
          purpose: dim('KNOWN', 1),
          ...extra,
        });

      const b: any = await service.createReview(
        {
          projectId,
          processedItemId: item.id,
          craapEvaluationId: a.evaluation.id,
          action: 'CORRECTED',
          comment: 'Correction 1',
          idempotencyKey: `corr1-${randomUUID()}`,
          correctedEvaluation: correctedPayload({}),
        },
        OWNER_ID,
      );
      expect(b.created).toBe(true);
      expect(b.correctedEvaluation.origin).toBe('HUMAN_CORRECTION');

      const c: any = await service.createReview(
        {
          projectId,
          processedItemId: item.id,
          craapEvaluationId: b.correctedEvaluation.id,
          action: 'CORRECTED',
          comment: 'Correction 2',
          idempotencyKey: `corr2-${randomUUID()}`,
          correctedEvaluation: correctedPayload({
            purpose: dim('KNOWN', 2),
            unknowns: [],
          }),
        },
        OWNER_ID,
      );
      expect(c.created).toBe(true);

      const effective: any = await service.getEffectiveEvaluation(
        projectId,
        item.id,
        OWNER_ID,
      );
      expect(effective.state).toBe('CORRECTED');
      expect(effective.effectiveEvaluationId).toBe(c.correctedEvaluation.id);
      expect(effective.resolutionIssue).toBeNull();
      expect(effective.reviews).toHaveLength(2);

      // A et B sont remplacées : plus aucune review acceptée.
      await expect(
        service.createReview(
          {
            projectId,
            processedItemId: item.id,
            craapEvaluationId: a.evaluation.id,
            action: 'REJECTED',
            comment: 'trop tard',
            idempotencyKey: `late-${randomUUID()}`,
          },
          OWNER_ID,
        ),
      ).rejects.toMatchObject({ status: 409 });

      // L'historique reste intact : 3 évaluations append-only.
      const count = await prisma.craapEvaluation.count({
        where: { project_id: projectId, processed_item_id: item.id },
      });
      expect(count).toBe(3);
    });

    it('annule entièrement une correction qui échoue (atomicité)', async () => {
      const item = await createItem(projectId);
      const qualification = await createQualification(projectId, item.id);
      const a: any = await service.createEvaluation(
        evaluationPayload(projectId, item.id, qualification.id),
        OWNER_ID,
      );
      const evaluationsBefore = await prisma.craapEvaluation.count({
        where: { project_id: projectId, processed_item_id: item.id },
      });
      const reviewsBefore = await prisma.craapEvaluationReview.count({
        where: { project_id: projectId, processed_item_id: item.id },
      });

      await expect(
        service.createReview(
          {
            projectId,
            processedItemId: item.id,
            craapEvaluationId: a.evaluation.id,
            action: 'CORRECTED',
            comment: 'Correction invalide',
            idempotencyKey: `rollback-${randomUUID()}`,
            correctedEvaluation: evaluationPayload(
              projectId,
              item.id,
              qualification.id,
              {
                authority: {
                  ...dim('KNOWN', 2),
                  anchors: [{ field: 'content_clean', quote: 'citation absente du document' }],
                },
              },
            ),
          },
          OWNER_ID,
        ),
      ).rejects.toMatchObject({ status: 400 });

      expect(
        await prisma.craapEvaluation.count({
          where: { project_id: projectId, processed_item_id: item.id },
        }),
      ).toBe(evaluationsBefore);
      expect(
        await prisma.craapEvaluationReview.count({
          where: { project_id: projectId, processed_item_id: item.id },
        }),
      ).toBe(reviewsBefore);
    });

    it('rejoue une correction à l’identique sans doublon, et refuse un payload différent (409)', async () => {
      const item = await createItem(projectId);
      const qualification = await createQualification(projectId, item.id);
      const a: any = await service.createEvaluation(
        evaluationPayload(projectId, item.id, qualification.id),
        OWNER_ID,
      );
      const key = `corr-idem-${randomUUID()}`;
      const payload = {
        projectId,
        processedItemId: item.id,
        craapEvaluationId: a.evaluation.id,
        action: 'CORRECTED' as const,
        comment: 'Correction idempotente',
        idempotencyKey: key,
        correctedEvaluation: evaluationPayload(projectId, item.id, qualification.id, {
          purpose: dim('KNOWN', 1),
        }),
      };

      const first: any = await service.createReview(payload, OWNER_ID);
      const replay: any = await service.createReview(payload, OWNER_ID);
      expect(first.created).toBe(true);
      expect(replay.created).toBe(false);
      expect(replay.correctedEvaluation.id).toBe(first.correctedEvaluation.id);

      const evaluationsAfterReplay = await prisma.craapEvaluation.count({
        where: { project_id: projectId, processed_item_id: item.id },
      });

      await expect(
        service.createReview(
          {
            ...payload,
            correctedEvaluation: evaluationPayload(projectId, item.id, qualification.id, {
              purpose: dim('KNOWN', 2),
              unknowns: [],
            }),
          },
          OWNER_ID,
        ),
      ).rejects.toMatchObject({ status: 409 });

      expect(
        await prisma.craapEvaluation.count({
          where: { project_id: projectId, processed_item_id: item.id },
        }),
      ).toBe(evaluationsAfterReplay);
    });
  });

  describe('périmètre', () => {
    it('refuse une évaluation inter-projets (404 document)', async () => {
      const item = await createItem(otherProjectId);
      await expect(
        service.createEvaluation(
          evaluationPayload(projectId, item.id, null, {
            relevance: dim('UNKNOWN', null),
          }),
          OWNER_ID,
        ),
      ).rejects.toMatchObject({ status: 404 });
    });
  });
});
