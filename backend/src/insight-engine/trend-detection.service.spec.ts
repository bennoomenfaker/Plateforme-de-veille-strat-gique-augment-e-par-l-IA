import { TrendDetectionService } from './trend-detection.service';

describe('TrendDetectionService — correctifs typage, N+1 et baisses à zéro', () => {
  const daysAgo = (d: number) => new Date(Date.now() - d * 24 * 60 * 60 * 1000);

  function buildService(enrichedItems: any[], processedItems: any[]) {
    const prisma: any = {
      enrichedItem: { findMany: jest.fn().mockResolvedValue(enrichedItems) },
      processedItem: { findMany: jest.fn().mockResolvedValue(processedItems) },
      trendPoint: { upsert: jest.fn().mockImplementation((args) => args) },
      $transaction: jest.fn().mockResolvedValue([]),
    };
    return { service: new TrendDetectionService(prisma), prisma };
  }

  it('sépare TOPIC et ENTITY de même libellé et charge les sources en une seule requête', async () => {
    const { service, prisma } = buildService(
      [
        {
          id: 'e1',
          processed_item_id: 'p1',
          enriched_at: daysAgo(2),
          topics: ['Hydrogène'],
          entities: ['Hydrogène'],
        },
        {
          id: 'e2',
          processed_item_id: 'p2',
          enriched_at: daysAgo(3),
          topics: ['Hydrogène'],
          entities: [],
        },
      ],
      [
        { id: 'p1', source_name: 'Source A', article_url: 'https://www.media-a.test/a', published_at: daysAgo(2), processed_at: daysAgo(2) },
        { id: 'p2', source_name: 'Source B', article_url: 'https://media-a.test/reprise', published_at: daysAgo(3), processed_at: daysAgo(3) },
        // Corpus traité sans enrichissement : il doit compter dans la part.
        { id: 'p3', source_name: 'Source C', published_at: daysAgo(4), processed_at: daysAgo(4) },
      ],
    );

    const res = await service.detectTrends('proj-1');
    expect(prisma.processedItem.findMany).toHaveBeenCalledTimes(1);
    const topicItem = res.emerging.find((x) => x.type === 'TOPIC' && x.name === 'Hydrogène');
    const entityItem = res.emerging.find((x) => x.type === 'ENTITY' && x.name === 'Hydrogène');
    expect(topicItem?.currentFreq).toBe(2);
    expect(topicItem?.currentCorpusVolume).toBe(3);
    expect(topicItem?.currentShare).toBeCloseTo(2 / 3);
    expect(topicItem?.sourceCount).toBe(2);
    expect(topicItem?.distinctSourceDomainCount).toBe(1);
    expect(topicItem?.sourceDomainCoverage).toBe(1);
    expect(entityItem?.currentFreq).toBe(1);
    expect(entityItem?.sourceCount).toBe(1);
    // Dédoublonné avant upsert DB (contrainte unique project_id, entity_name, date)
    expect(prisma.trendPoint.upsert).toHaveBeenCalledTimes(1);
  });

  it('détecte les baisses jusqu’à zéro dans trendingDown', async () => {
    const { service } = buildService(
      [
        {
          id: 'old-1',
          processed_item_id: 'p-old',
          enriched_at: daysAgo(40),
          topics: ['AncienThème'],
          entities: [],
        },
        {
          id: 'new-1',
          processed_item_id: 'p-new',
          enriched_at: daysAgo(5),
          topics: ['NouveauThème'],
          entities: [],
        },
      ],
      [
        { id: 'p-old', source_name: 'Source B', published_at: daysAgo(40), processed_at: daysAgo(40) },
        { id: 'p-new', source_name: 'Source A', published_at: daysAgo(5), processed_at: daysAgo(5) },
      ],
    );

    const res = await service.detectTrends('proj-1');
    expect(res.trendingDown.some((t) => t.name === 'AncienThème' && t.variationPercent === -100)).toBe(true);
    expect(res.emerging.some((t) => t.name === 'NouveauThème')).toBe(true);
    // Lot C : un sujet sans passé n'a pas de variation relative calculable.
    // L'ancien code fabriquait 100 % ; le corrigé expose null et le sujet
    // reste porté par la liste emerging, pas par trendingUp.
    const nouveau = res.emerging.find((t) => t.name === 'NouveauThème');
    expect(nouveau?.variationPercent).toBeNull();
    expect(res.trendingUp.some((t) => t.name === 'NouveauThème')).toBe(false);
  });

  it('place la borne exacte J-30 dans la période actuelle, sans chevauchement', async () => {
    const fixedNow = new Date('2026-12-30T12:00:00.000Z');
    jest.useFakeTimers().setSystemTime(fixedNow);
    try {
      const boundary = new Date(fixedNow.getTime() - 30 * 24 * 60 * 60 * 1000);
      const { service } = buildService(
        [{ id: 'e-boundary', processed_item_id: 'p-boundary', topics: ['Seuil'], entities: [] }],
        [{ id: 'p-boundary', source_name: 'Source', published_at: boundary, processed_at: boundary }],
      );
      const result = await service.detectTrends('proj-boundary');
      const emerging = result.emerging.find((item) => item.name === 'Seuil');
      expect(emerging?.currentFreq).toBe(1);
      expect(emerging?.previousFreq).toBe(0);
      expect(emerging?.currentCorpusVolume).toBe(1);
      expect(emerging?.previousCorpusVolume).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('ignore proprement un projet vide sans transaction inutile', async () => {
    const { service, prisma } = buildService([], []);
    const res = await service.detectTrends('proj-empty');
    expect(res.trendingUp).toEqual([]);
    expect(res.trendingDown).toEqual([]);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
