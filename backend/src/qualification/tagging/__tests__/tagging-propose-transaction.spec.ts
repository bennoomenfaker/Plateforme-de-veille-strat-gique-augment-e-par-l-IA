import { BadRequestException, NotFoundException } from '@nestjs/common';
import { TagDimension, TagSource } from '../../../../generated/prisma';
import { TaggingService } from '../tagging.service';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const EVIDENCE_ID = '22222222-2222-4222-8222-222222222222';

function makePrisma(options: {
  existing?: any[];
  definitions?: any[];
  failFirstCreateWithP2002?: boolean;
} = {}) {
  const state = new Map<string, any>();
  for (const row of options.existing ?? []) {
    state.set(`${row.dimension}|${row.tag_value}|${row.target_id}`, row);
  }
  let createAttempts = 0;
  const key = (where: any) => {
    const k = where.evidence_id_dimension_tag_value_target_id;
    return `${k.dimension}|${k.tag_value}|${k.target_id}`;
  };
  const prisma: any = {
    evidence: {
      findFirst: jest.fn().mockResolvedValue({ id: EVIDENCE_ID }),
    },
    projectTagDefinition: {
      findMany: jest
        .fn()
        .mockResolvedValue(
          options.definitions ?? [
            {
              id: 'def-1',
              project_id: PROJECT_ID,
              dimension: TagDimension.NATURE,
              value: 'INFORMATION',
              normalized_value: 'information',
              aliases: [],
              is_active: true,
            },
            {
              id: 'def-2',
              project_id: PROJECT_ID,
              dimension: TagDimension.REVIEW_STATUS,
              value: 'A_EXAMINER',
              normalized_value: 'a examiner',
              aliases: [],
              is_active: true,
            },
          ],
        ),
    },
    informationTag: {
      findUnique: jest.fn().mockImplementation(async ({ where }) => state.get(key(where)) ?? null),
      findMany: jest.fn().mockImplementation(async () => [...state.values()]),
      create: jest.fn().mockImplementation(async ({ data }) => {
        createAttempts++;
        const k = `${data.dimension}|${data.tag_value}|${data.target_id}`;
        if (options.failFirstCreateWithP2002 && createAttempts === 1) {
          // Simule une insertion concurrente arrivée entre le findUnique et create.
          state.set(k, {
            ...data,
            id: 'tag-concurrent',
            source: TagSource.RULE,
            validated: false,
          });
          const error: any = new Error('Unique constraint failed');
          error.code = 'P2002';
          throw error;
        }
        const created = { ...data, id: `tag-${createAttempts}` };
        state.set(k, created);
        return created;
      }),
      update: jest.fn().mockImplementation(async ({ where, data }) => {
        const k = key(where);
        const updated = { ...state.get(k), ...data };
        state.set(k, updated);
        return updated;
      }),
    },
    $transaction: jest.fn().mockImplementation(async (callback) => callback(prisma)),
  };
  return { prisma, state };
}

describe('B3 — TaggingService.proposeTags (transaction / P2002 / protection)', () => {
  it('exécute les écritures dans une transaction interactive', async () => {
    const { prisma } = makePrisma();
    const service = new TaggingService(prisma);
    const result = await service.proposeTags(PROJECT_ID, EVIDENCE_ID, [
      { dimension: TagDimension.NATURE, tagValue: 'INFORMATION', source: TagSource.LLM },
      { dimension: TagDimension.REVIEW_STATUS, tagValue: 'A_EXAMINER', source: TagSource.RULE },
    ]);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(result.applied).toHaveLength(2);
    expect(result.rejected).toHaveLength(0);
    expect(result.skipped).toHaveLength(0);
  });

  it('protège les tags ANALYST / RULE / validated contre un rejeu RULE', async () => {
    const { prisma, state } = makePrisma({
      existing: [
        {
          id: 'tag-analyst',
          dimension: TagDimension.REVIEW_STATUS,
          tag_value: 'A_EXAMINER',
          target_id: '',
          source: TagSource.ANALYST,
          validated: true,
        },
      ],
    });
    const service = new TaggingService(prisma);
    const result = await service.proposeTags(PROJECT_ID, EVIDENCE_ID, [
      {
        dimension: TagDimension.REVIEW_STATUS,
        tagValue: 'A_EXAMINER',
        source: TagSource.RULE,
        validated: false,
      },
    ]);

    expect(result.applied).toHaveLength(0);
    expect(result.skipped).toHaveLength(1);
    expect(state.get('REVIEW_STATUS|A_EXAMINER|').source).toBe(TagSource.ANALYST);
    expect(state.get('REVIEW_STATUS|A_EXAMINER|').validated).toBe(true);
  });

  it('résout une collision P2002 concurrente sans écraser le tag protégé', async () => {
    const { prisma, state } = makePrisma({ failFirstCreateWithP2002: true });
    const service = new TaggingService(prisma);
    const result = await service.proposeTags(PROJECT_ID, EVIDENCE_ID, [
      { dimension: TagDimension.NATURE, tagValue: 'INFORMATION', source: TagSource.RULE },
      { dimension: TagDimension.REVIEW_STATUS, tagValue: 'A_EXAMINER', source: TagSource.RULE },
    ]);

    expect(result.applied).toHaveLength(1);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0].source).toBe(TagSource.RULE);
    expect(state.get('NATURE|INFORMATION|').source).toBe(TagSource.RULE);
  });

  it('conserve strict : un lot invalide est refusé sans aucune écriture', async () => {
    const { prisma, state } = makePrisma();
    const service = new TaggingService(prisma);
    await expect(
      service.proposeTags(
        PROJECT_ID,
        EVIDENCE_ID,
        [
          { dimension: TagDimension.NATURE, tagValue: 'INFORMATION', source: TagSource.LLM },
          {
            dimension: TagDimension.REVIEW_STATUS,
            tagValue: 'VALIDE',
            source: TagSource.LLM,
          },
        ],
        { strict: true },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(state.size).toBe(0);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('conserve l’isolation multi-projets (preuve hors périmètre)', async () => {
    const { prisma } = makePrisma();
    prisma.evidence.findFirst.mockResolvedValue(null);
    const service = new TaggingService(prisma);
    await expect(
      service.proposeTags(PROJECT_ID, EVIDENCE_ID, [
        { dimension: TagDimension.NATURE, tagValue: 'INFORMATION' },
      ]),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('ne lève pas une erreur non-P2002 de façon silencieuse', async () => {
    const { prisma } = makePrisma();
    const error: any = new Error('db down');
    error.code = 'P1001';
    prisma.informationTag.create.mockRejectedValue(error);
    const service = new TaggingService(prisma);
    await expect(
      service.proposeTags(PROJECT_ID, EVIDENCE_ID, [
        { dimension: TagDimension.NATURE, tagValue: 'INFORMATION', source: TagSource.LLM },
      ]),
    ).rejects.toBe(error);
  });
});
