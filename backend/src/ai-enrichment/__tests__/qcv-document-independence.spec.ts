import { AiEnrichmentService } from '../ai-enrichment.service';

describe('QCV — indépendance documentaire (lot 1)', () => {
  it('une reprise citée différemment sur deux sites reçoit une seule clé', async () => {
    const document = (id: string) => ({
      id, article_url: `https://${id}.com/n`, source_url: null, source_name: id,
      title: 'Depeche', content_clean: 'Texte commun', content_excerpt: null,
    });
    const prisma: any = {
      enrichedItem: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'e1', processed_item_id: 'a' },
          { id: 'e2', processed_item_id: 'b' },
        ]),
      },
      processedItem: { findMany: jest.fn().mockResolvedValue([document('a'), document('b')]) },
    };
    const context: any = { prisma };
    const keys = await (AiEnrichmentService.prototype as any).documentGroupKeys.call(context, [
      { enriched_item_id: 'e1' },
      { enriched_item_id: 'e2' },
    ]);
    expect(keys.get('e1')).toBe(keys.get('e2'));
  });
});
