import { SignalProvenanceService } from './signal-provenance.service';

const seen = new Date('2026-12-27T10:00:00Z');
const link = (id: string, at = seen) => ({ processed_item_id: id, window: 'CURRENT', last_detected_at: at });
const document = (id: string) => ({
  id, title: 'Depeche', content_clean: 'Texte commun', content_excerpt: null,
  article_url: `https://${id}.com/n`, source_url: null, source_name: id, published_at: seen,
});

function build(signal: any) {
  const prisma: any = {
    weakSignal: { findFirst: jest.fn().mockResolvedValue(signal) },
    weakSignalDocument: {
      findMany: jest.fn().mockResolvedValue([link('a'), link('b'), link('old', new Date(0))]),
    },
    processedItem: { findMany: jest.fn().mockResolvedValue([document('a'), document('b')]) },
    enrichedItem: {
      findMany: jest.fn().mockResolvedValue([{ id: 'e-a', processed_item_id: 'a', analysis_version: 2 }]),
    },
    craapEvaluation: { findMany: jest.fn().mockResolvedValue([]) },
    weakSignalReviewHistory: { findMany: jest.fn().mockResolvedValue([]) },
    evidence: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'v2', enriched_item_id: 'e-a', analysis_version: 2, polarity: 'CONTRADICT' },
        { id: 'v1', enriched_item_id: 'e-a', analysis_version: 1, polarity: 'SUPPORT' },
      ]),
    },
  };
  const sources: any = {
    resolveForUrl: jest.fn().mockResolvedValue({ grade: 'UNKNOWN', justification: null }),
  };
  return { prisma, service: new SignalProvenanceService(prisma, sources, {} as any) };
}

describe('SignalProvenanceService', () => {
  it('remonte aux documents de la dernière détection, sans inventer de CRAAP', async () => {
    const { service, prisma } = build({ id: 's', last_seen_at: seen, method_version: 'independence-v2' });
    const result = await service.getProvenance('p', 's', 'u');
    expect(prisma.processedItem.findMany).toHaveBeenCalledWith({
      where: { project_id: 'p', id: { in: ['a', 'b'] } },
    });
    expect(result.independent_sources).toBe(1);
    expect(result.documents[0].craap).toBeNull();
    expect(result.confidence.level).toBe('FAIBLE');
    expect(result.documents[0].evidence.map((e) => e.id)).toEqual(['v2']);
    expect(result.limitations.join(' ')).toMatch(/contredisent/);
  });

  it('refuse un signal hors projet', async () => {
    await expect(build(null).service.getProvenance('p', 's', 'u')).rejects.toThrow('introuvable');
  });
});
