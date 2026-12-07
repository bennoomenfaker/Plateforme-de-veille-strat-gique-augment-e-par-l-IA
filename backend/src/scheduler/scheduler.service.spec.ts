import { Test, TestingModule } from '@nestjs/testing';
import { SchedulerService } from './scheduler.service';
import { PrismaService } from '../prisma/prisma.service';
import { CollectionManager } from '../collection-engine/collection.manager';

describe('SchedulerService', () => {
  let service: SchedulerService;
  let prisma: { collectionPlan: { findMany: jest.Mock; update: jest.Mock } };
  let collectionManager: { runCollectionPlan: jest.Mock };

  beforeEach(async () => {
    prisma = {
      collectionPlan: {
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    collectionManager = {
      runCollectionPlan: jest.fn().mockResolvedValue({}),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SchedulerService,
        { provide: PrismaService, useValue: prisma },
        { provide: CollectionManager, useValue: collectionManager },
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
});
