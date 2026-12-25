import { RssService } from '../rss.service';

describe('RssService', () => {
  const polite = {
    run: (_url: string, request: () => Promise<unknown>) => request(),
    httpAgent: () => undefined,
    httpsAgent: () => undefined,
  } as any;

  it('retourne une liste vide pour un flux valide sans article', async () => {
    const service = new RssService(polite);
    jest.spyOn((service as any).parser, 'parseURL').mockResolvedValue({ items: [] });

    await expect(service.fetch('https://example.test/feed.xml')).resolves.toEqual([]);
  });

  it('propage une erreur de flux au lieu de la convertir en liste vide', async () => {
    const service = new RssService(polite);
    jest
      .spyOn((service as any).parser, 'parseURL')
      .mockRejectedValue(new Error('HTTP 503'));

    await expect(service.fetch('https://example.test/feed.xml')).rejects.toThrow(
      'Échec de collecte RSS (https://example.test/feed.xml): HTTP 503',
    );
  });
});
