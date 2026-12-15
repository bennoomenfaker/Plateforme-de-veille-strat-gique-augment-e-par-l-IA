import { Test, TestingModule } from '@nestjs/testing';
import { SchedulerService } from './scheduler.service';
import { PrismaService } from '../prisma/prisma.service';
import { CollectionManager } from '../collection-engine/collection.manager';
import { ProcessingService } from '../processing/processing.service';

describe('SchedulerService', () => {
  let service: SchedulerService;
  let prisma: {
    collectionPlan: { findMany: jest.Mock; update: jest.Mock };
    rawItem: { findMany: jest.Mock };
  };
  let collectionManager: { runCollectionPlan: jest.Mock };
  let processingService: { processByPlan: jest.Mock };

  beforeEach(async () => {
    prisma = {
      collectionPlan: {
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({}),
      },
      rawItem: { findMany: jest.fn().mockResolvedValue([]) },
    };
    collectionManager = {
      runCollectionPlan: jest.fn().mockResolvedValue({}),
    };
    processingService = {
      processByPlan: jest
        .fn()
        .mockResolvedValue({ processed: 0, skipped: 0, failed: 0, total: 0 }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SchedulerService,
        { provide: PrismaService, useValue: prisma },
        { provide: CollectionManager, useValue: collectionManager },
        { provide: ProcessingService, useValue: processingService },
      ],
    }).compile();

    service = module.get<SchedulerService>(SchedulerService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('ne lance aucune collecte quand aucun plan n’est dû', async () => {
    await service.handleCron();

    expect(prisma.collectionPlan.findMany).toHaveBeenCalled();
    expect(collectionManager.runCollectionPlan).not.toHaveBeenCalled();
  });

  describe('handleProcessingCatchUp', () => {
    it('ne traite rien quand aucun RawItem n’est en attente', async () => {
      await service.handleProcessingCatchUp();

      expect(prisma.rawItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            processed_item: { is: null },
            collection_plan_id: { not: null },
          }),
          take: expect.any(Number),
        }),
      );
      expect(processingService.processByPlan).not.toHaveBeenCalled();
    });

    it('rattrape chaque plan avec un déclencheur SCHEDULED', async () => {
      prisma.rawItem.findMany.mockResolvedValue([
        { collection_plan_id: 'plan-1' },
        { collection_plan_id: 'plan-2' },
      ]);

      await service.handleProcessingCatchUp();

      expect(processingService.processByPlan).toHaveBeenCalledTimes(2);
      expect(processingService.processByPlan).toHaveBeenCalledWith(
        'plan-1',
        'SCHEDULED',
      );
      expect(processingService.processByPlan).toHaveBeenCalledWith(
        'plan-2',
        'SCHEDULED',
      );
    });

    it('continue sur les autres plans quand l’un échoue', async () => {
      prisma.rawItem.findMany.mockResolvedValue([
        { collection_plan_id: 'plan-1' },
        { collection_plan_id: 'plan-2' },
      ]);
      processingService.processByPlan
        .mockRejectedValueOnce(new Error('processing indisponible'))
        .mockResolvedValueOnce({ processed: 1, skipped: 0, failed: 0, total: 1 });

      await expect(service.handleProcessingCatchUp()).resolves.toBeUndefined();

      expect(processingService.processByPlan).toHaveBeenCalledTimes(2);
    });

    it('ne dépasse pas la borne de plans par tick', async () => {
      const many = Array.from({ length: 12 }, (_, i) => ({
        collection_plan_id: `plan-${i + 1}`,
      }));
      // La borne est appliquée par la base via `take` : le mock la reflète.
      prisma.rawItem.findMany.mockImplementation((args: any) =>
        Promise.resolve(many.slice(0, args.take)),
      );

      await service.handleProcessingCatchUp();

      expect(prisma.rawItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ take: 5 }),
      );
      expect(processingService.processByPlan).toHaveBeenCalledTimes(5);
    });
  });
});
