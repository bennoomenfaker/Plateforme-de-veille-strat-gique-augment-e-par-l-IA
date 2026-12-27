import { TagSource } from '../../../../generated/prisma';
import { TaggingService } from '../tagging.service';

/**
 * P1-01 — provenance et validation imposées par le service.
 *
 * Prisma est simulé en mémoire : aucun accès base, aucune variable
 * d'environnement, aucun conteneur.
 */

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const EVIDENCE_ID = '22222222-2222-4222-8222-222222222222';

function keyOf(where: any): string {
  const k = where.evidence_id_dimension_tag_value_target_id ?? where;
  if (where.id) return `id:${where.id}`;
  return `${k.dimension}|${k.tag_value}|${k.target_id}`;
}

function makePrisma(existingRows: any[] = []) {
  const state = new Map<string, any>();
  for (const row of existingRows) {
    state.set(`${row.dimension}|${row.tag_value}|${row.target_id}`, row);
    state.set(`id:${row.id}`, row);
  }
  let created = 0;
  const prisma: any = {
    evidence: {
      findFirst: jest.fn().mockResolvedValue({ id: EVIDENCE_ID }),
    },
    projectTagDefinition: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    informationTag: {
      findUnique: jest
        .fn()
        .mockImplementation(async ({ where }) => state.get(keyOf(where)) ?? null),
      findFirst: jest
        .fn()
        .mockImplementation(async ({ where }) => state.get(`id:${where.id}`) ?? null),
      findMany: jest.fn().mockImplementation(async () => [...state.values()]),
      create: jest.fn().mockImplementation(async ({ data }) => {
        created += 1;
        const row = { ...data, id: `tag-created-${created}` };
        state.set(`${row.dimension}|${row.tag_value}|${row.target_id}`, row);
        state.set(`id:${row.id}`, row);
        return row;
      }),
      update: jest.fn().mockImplementation(async ({ where, data }) => {
        const current =
          state.get(`id:${where.id}`) ?? state.get(keyOf(where)) ?? {};
        const row = { ...current, ...data };
        state.set(`${row.dimension}|${row.tag_value}|${row.target_id}`, row);
        state.set(`id:${row.id}`, row);
        return row;
      }),
    },
    $transaction: jest.fn().mockImplementation(async (callback) => callback(prisma)),
  };
  return { prisma, state };
}

describe('TaggingService — provenance imposée par le serveur (P1-01)', () => {
  it('S1 proposeTags force RULE et validated=false malgré source/validated du corps', async () => {
    const { prisma, state } = makePrisma();
    const service = new TaggingService(prisma);

    await service.proposeTags(PROJECT_ID, EVIDENCE_ID, [
      {
        dimension: 'NATURE' as any,
        tagValue: 'Information',
        source: TagSource.ANALYST,
        validated: true,
      },
    ]);

    const row = state.get('NATURE|Information|');
    expect(row.source).toBe(TagSource.RULE);
    expect(row.validated).toBe(false);
  });

  it('S2 proposeTags force RULE et validated=false même avec source LLM', async () => {
    const { prisma, state } = makePrisma();
    const service = new TaggingService(prisma);

    // `source: LLM` est la valeur par défaut historique du moteur d'étiquetage.
    // (`validated: true` avec LLM est refusé par `tag-rules.ts`, inchangé.)
    await service.proposeTags(PROJECT_ID, EVIDENCE_ID, [
      {
        dimension: 'NATURE' as any,
        tagValue: 'Information',
        source: TagSource.LLM,
      },
    ]);

    const row = state.get('NATURE|Information|');
    expect(row.source).toBe(TagSource.RULE);
    expect(row.validated).toBe(false);
  });

  it('S3 addAnalystTags force ANALYST et validated=false', async () => {
    const { prisma, state } = makePrisma();
    const service = new TaggingService(prisma);

    await service.addAnalystTags(PROJECT_ID, EVIDENCE_ID, [
      { dimension: 'NATURE' as any, tagValue: 'Information' },
    ]);

    const row = state.get('NATURE|Information|');
    expect(row.source).toBe(TagSource.ANALYST);
    expect(row.validated).toBe(false);
  });

  it('S4 addAnalystTags ignore validated=true du corps', async () => {
    const { prisma, state } = makePrisma();
    const service = new TaggingService(prisma);

    await service.addAnalystTags(PROJECT_ID, EVIDENCE_ID, [
      {
        dimension: 'NATURE' as any,
        tagValue: 'Information',
        // `source: ANALYST` : sinon `tag-rules.ts` refuse `validated: true`
        // pour une proposition LLM. Ce test cible le service, pas les règles.
        source: TagSource.ANALYST,
        validated: true,
      },
    ]);

    expect(state.get('NATURE|Information|').validated).toBe(false);
  });

  it('S5 setTagValidation(true) sur LLM produit ANALYST validée', async () => {
    const llmRow = {
      id: 'tag-llm',
      project_id: PROJECT_ID,
      evidence_id: EVIDENCE_ID,
      dimension: 'NATURE',
      tag_value: 'Information',
      target_id: '',
      source: TagSource.LLM,
      validated: false,
    };
    const { prisma } = makePrisma([llmRow]);
    const service = new TaggingService(prisma);

    const result = await service.setTagValidation(PROJECT_ID, 'tag-llm', true);

    expect(result.validated).toBe(true);
    expect(result.source).toBe(TagSource.ANALYST);
  });

  it('S6 setTagValidation(true) sur RULE conserve RULE', async () => {
    const ruleRow = {
      id: 'tag-rule',
      project_id: PROJECT_ID,
      evidence_id: EVIDENCE_ID,
      dimension: 'NATURE',
      tag_value: 'Information',
      target_id: '',
      source: TagSource.RULE,
      validated: false,
    };
    const { prisma } = makePrisma([ruleRow]);
    const service = new TaggingService(prisma);

    const result = await service.setTagValidation(PROJECT_ID, 'tag-rule', true);

    expect(result.validated).toBe(true);
    expect(result.source).toBe(TagSource.RULE);
  });

  it('S7 un rejeu automatique ne détruit pas une validation humaine', async () => {
    const validatedRow = {
      id: 'tag-validated',
      project_id: PROJECT_ID,
      evidence_id: EVIDENCE_ID,
      dimension: 'NATURE',
      tag_value: 'Information',
      target_id: '',
      source: TagSource.RULE,
      validated: true,
    };
    const { prisma, state } = makePrisma([validatedRow]);
    const service = new TaggingService(prisma);

    const result = await service.proposeTags(PROJECT_ID, EVIDENCE_ID, [
      { dimension: 'NATURE' as any, tagValue: 'Information' },
    ]);

    expect(result.applied).toHaveLength(0);
    expect(result.skipped).toHaveLength(1);
    expect(state.get('NATURE|Information|').validated).toBe(true);
  });
});
