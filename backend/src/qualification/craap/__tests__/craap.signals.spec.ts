import { NotFoundException } from '@nestjs/common';
import { CraapSignalsService } from '../craap.signals.service';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const ITEM_ID = '22222222-2222-4222-8222-222222222222';
const REFERENCE = new Date('2026-12-19T00:00:00.000Z');

function row(overrides: Record<string, any> = {}) {
  return {
    id: 'qual-1',
    project_id: PROJECT_ID,
    processed_item_id: ITEM_ID,
    decision: 'KEEP',
    evaluated_at: new Date('2026-11-01T00:00:00.000Z'),
    _count: { superseded_by: 0 },
    ...overrides,
  };
}

describe('CraapSignalsService (P3)', () => {
  let prisma: any;
  let service: CraapSignalsService;

  beforeEach(() => {
    prisma = {
      processedItem: { findFirst: jest.fn() },
      documentQualification: { findMany: jest.fn().mockResolvedValue([]) },
    };
    service = new CraapSignalsService(prisma as any);
  });

  function item(overrides: Record<string, any> = {}) {
    return {
      id: ITEM_ID,
      published_at: new Date('2026-12-01T00:00:00.000Z'),
      project: { monitoring_type: 'COMPETITIVE' },
      ...overrides,
    };
  }

  it('document introuvable pour le projet => NotFoundException', async () => {
    prisma.processedItem.findFirst.mockResolvedValue(null);
    await expect(service.computeSignals(PROJECT_ID, ITEM_ID, REFERENCE)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('lit la qualification courante avec la convention du service existant', async () => {
    prisma.processedItem.findFirst.mockResolvedValue(item());
    prisma.documentQualification.findMany.mockResolvedValue([row()]);

    const result = await service.computeSignals(PROJECT_ID, ITEM_ID, REFERENCE);

    expect(prisma.documentQualification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { project_id: PROJECT_ID, processed_item_id: ITEM_ID },
        orderBy: [{ evaluated_at: 'desc' }, { id: 'desc' }],
        select: expect.objectContaining({ _count: { select: { superseded_by: true } } }),
      }),
    );
    expect(result.qualificationId).toBe('qual-1');
    expect(result.relevance.status).toBe('KNOWN');
    expect(result.relevance.score).toBe(2);
  });

  it('ne lit aucune date de collecte : seul published_at est sélectionné', async () => {
    prisma.processedItem.findFirst.mockResolvedValue(item());

    await service.computeSignals(PROJECT_ID, ITEM_ID, REFERENCE);

    const select = prisma.processedItem.findFirst.mock.calls[0][0].select;
    expect(select.published_at).toBe(true);
    expect(JSON.stringify(select)).not.toMatch(/fetched_at|processed_at|raw_item/);
  });

  it('currency récente + relevance KEEP => 2 / 2, aucune limitation', async () => {
    prisma.processedItem.findFirst.mockResolvedValue(item());
    prisma.documentQualification.findMany.mockResolvedValue([row()]);

    const result = await service.computeSignals(PROJECT_ID, ITEM_ID, REFERENCE);

    expect(result.currency.score).toBe(2);
    expect(result.relevance.score).toBe(2);
    expect(result.unknowns).toEqual([]);
    expect(result.limitations).toEqual([]);
    expect(result.currencyProfilesVersion).toBe('craap-currency-profiles-v1');
    expect(result.rulesetVersion).toBe('craap-deterministic-v1');
  });

  it('document sans date de publication => currency UNKNOWN, relevance indépendante', async () => {
    prisma.processedItem.findFirst.mockResolvedValue(item({ published_at: null }));
    prisma.documentQualification.findMany.mockResolvedValue([row({ decision: 'REVIEW' })]);

    const result = await service.computeSignals(PROJECT_ID, ITEM_ID, REFERENCE);

    expect(result.currency.status).toBe('UNKNOWN');
    expect(result.currency.score).toBeNull();
    expect(result.relevance.score).toBe(1);
    expect(result.unknowns).toEqual(['currency_published_at_missing']);
  });

  it('qualification remplacée uniquement => relevance UNKNOWN, score null', async () => {
    prisma.processedItem.findFirst.mockResolvedValue(item());
    prisma.documentQualification.findMany.mockResolvedValue([
      row({ id: 'replaced', _count: { superseded_by: 1 } }),
    ]);

    const result = await service.computeSignals(PROJECT_ID, ITEM_ID, REFERENCE);

    expect(result.relevance.status).toBe('UNKNOWN');
    expect(result.relevance.score).toBeNull();
    expect(result.qualificationId).toBeNull();
  });

  it('plusieurs qualifications historiques => la plus récente courante est retenue', async () => {
    prisma.processedItem.findFirst.mockResolvedValue(item());
    prisma.documentQualification.findMany.mockResolvedValue([
      row({ id: 'replaced', decision: 'EXCLUDE', _count: { superseded_by: 1 } }),
      row({ id: 'current-old', decision: 'REVIEW', evaluated_at: new Date('2026-06-01T00:00:00.000Z') }),
      row({ id: 'current-new', decision: 'KEEP', evaluated_at: new Date('2026-12-01T00:00:00.000Z') }),
    ]);

    const result = await service.computeSignals(PROJECT_ID, ITEM_ID, REFERENCE);

    expect(result.qualificationId).toBe('current-new');
    expect(result.relevance.score).toBe(2);
  });

  it('aucune qualification => relevance UNKNOWN et currency calculée', async () => {
    prisma.processedItem.findFirst.mockResolvedValue(item({ published_at: '2025-01-01T00:00:00.000Z' }));
    prisma.documentQualification.findMany.mockResolvedValue([]);

    const result = await service.computeSignals(PROJECT_ID, ITEM_ID, REFERENCE);

    expect(result.relevance.status).toBe('UNKNOWN');
    expect(result.currency.score).toBe(1);
    expect(result.unknowns).toEqual(['relevance_qualification_missing']);
  });

  it('type de veille absent => profil DEFAULT, aucune erreur', async () => {
    prisma.processedItem.findFirst.mockResolvedValue(item({ project: null }));

    const result = await service.computeSignals(PROJECT_ID, ITEM_ID, REFERENCE);

    expect(result.currency.profile?.name).toBe('DEFAULT');
    expect(result.currency.status).toBe('KNOWN');
  });
});
