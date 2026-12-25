import { BadRequestException } from '@nestjs/common';
import { CollectionPlansService } from './collection-plans.service';

describe('CollectionPlansService.createCollectionPlan', () => {
  function createService(planResult: any = { id: 'plan-1' }) {
    const prisma: any = {
      projectHypothesis: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'hypothesis-1',
          axis: {
            objective: {
              project: {
                id: 'project-1',
                start_date: new Date('2020-01-01T00:00:00.000Z'),
                end_date: null,
              },
            },
          },
        }),
      },
      collectionPlan: {
        create: jest.fn().mockResolvedValue(planResult),
      },
      userActivityLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const orgAccess: any = {
      assertProjectWrite: jest.fn().mockResolvedValue(undefined),
    };
    return { service: new CollectionPlansService(prisma, orgAccess), prisma };
  }

  it('crée le plan, les sources et les mots-clés dans une seule écriture', async () => {
    const planResult = {
      id: 'plan-1',
      sources: [{ metadata: { api_key: 'do-not-return' } }],
      keywords: [{ keyword: 'IA' }],
    };
    const { service, prisma } = createService(planResult);

    const result = await service.createCollectionPlan(
      'hypothesis-1',
      'user-1',
      {
        question: 'Suivre les investissements IA',
        frequency: 'DAILY',
        sources: [
          {
            source_type: 'RSS',
            source_label: '  Flux presse  ',
            source_url: 'https://news.example.test/feed',
          },
        ],
        keywords: [{ keyword: '  intelligence artificielle  ', keyword_type: 'INCLUDE' }],
      },
    );

    expect(prisma.collectionPlan.create).toHaveBeenCalledTimes(1);
    expect(prisma.collectionPlan.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sources: {
            create: [
              expect.objectContaining({
                source_type: 'RSS',
                source_label: 'Flux presse',
                source_url: 'https://news.example.test/feed',
              }),
            ],
          },
          keywords: {
            create: [
              { keyword: 'intelligence artificielle', keyword_type: 'INCLUDE' },
            ],
          },
        }),
        include: { sources: true, keywords: true },
      }),
    );
    expect(JSON.stringify(result)).not.toContain('do-not-return');
  });

  it('rejette une source invalide avant toute écriture du plan', async () => {
    const { service, prisma } = createService();

    await expect(
      service.createCollectionPlan('hypothesis-1', 'user-1', {
        question: 'Question',
        frequency: 'DAILY',
        sources: [{ source_type: 'RSS', source_url: 'javascript:alert(1)' }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.collectionPlan.create).not.toHaveBeenCalled();
  });

  it('rejette un élément source mal formé sans erreur serveur ni écriture', async () => {
    const { service, prisma } = createService();

    await expect(
      service.createCollectionPlan('hypothesis-1', 'user-1', {
        question: 'Question',
        frequency: 'DAILY',
        sources: [null],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.collectionPlan.create).not.toHaveBeenCalled();
  });

  it('rejette un mot-clé vide avant toute écriture du plan', async () => {
    const { service, prisma } = createService();

    await expect(
      service.createCollectionPlan('hypothesis-1', 'user-1', {
        question: 'Question',
        frequency: 'DAILY',
        keywords: [{ keyword: '   ' }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.collectionPlan.create).not.toHaveBeenCalled();
  });
});
