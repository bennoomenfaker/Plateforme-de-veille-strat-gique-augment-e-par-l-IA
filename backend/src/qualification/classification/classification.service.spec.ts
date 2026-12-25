import { BadRequestException } from '@nestjs/common';
import { ClassificationService } from './classification.service';
import { OrgAccessService } from '../../common/org-access.service';
import { PrismaService } from '../../prisma/prisma.service';

describe('ClassificationService qualified corpus', () => {
  const projectId = 'project-1';
  const userId = 'user-1';

  function createService() {
    const count = jest.fn().mockResolvedValue(31);
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = {
      processedItem: { count, findMany },
    } as unknown as PrismaService;
    const orgAccess = {
      assertProjectRead: jest.fn().mockResolvedValue(undefined),
    } as unknown as OrgAccessService;
    return {
      service: new ClassificationService(prisma, orgAccess),
      count,
      findMany,
      orgAccess,
    };
  }

  it('applies corpus filters in the database and returns the requested page', async () => {
    const { service, count, findMany, orgAccess } = createService();

    const result = await service.getQualifiedCorpus(projectId, userId, {
      page: 2,
      limit: 30,
      decision: 'KEEP',
      language: 'FR',
      axis_id: 'axis-1',
      date_from: '2026-01-01T00:00:00.000Z',
      classification_status: 'TO_REVIEW',
    });

    expect(orgAccess.assertProjectRead).toHaveBeenCalledWith(projectId, userId);
    expect(count).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ project_id: projectId, language: 'fr' }),
    }));
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      skip: 30,
      take: 30,
      where: expect.objectContaining({
        AND: expect.arrayContaining([
          { metadata: { path: ['classification', 'status'], equals: 'TO_REVIEW' } },
          { metadata: { path: ['classification', 'axis_ids'], array_contains: ['axis-1'] } },
        ]),
        qualifications: {
          some: { decision: 'KEEP', superseded_by: { none: {} } },
        },
      }),
    }));
    expect(result).toMatchObject({
      page: 2,
      page_size: 30,
      total: 31,
      total_pages: 2,
      data: [],
    });
  });

  it('rejects invalid date filters instead of silently ignoring them', async () => {
    const { service } = createService();

    await expect(
      service.getQualifiedCorpus(projectId, userId, { date_from: 'not-a-date' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
