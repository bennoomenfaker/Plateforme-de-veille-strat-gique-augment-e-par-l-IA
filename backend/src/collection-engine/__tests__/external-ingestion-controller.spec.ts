import { CollectionController } from '../collection.controller';

describe('CollectionController — ingestion externe', () => {
  it('exige le droit projet d’écriture pour les pushes n8n', async () => {
    const accounts: any = {
      authenticateToken: jest.fn().mockResolvedValue({
        id: 'account-1', user_id: 'user-1', provider: 'N8N',
      }),
      recordIngestion: jest.fn().mockResolvedValue(undefined),
    };
    const ingestion: any = {
      ingest: jest.fn().mockResolvedValue({ created: 1, failed: 0 }),
    };
    const controller = new CollectionController(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      ingestion,
      accounts,
    );

    await expect(controller.ingestExternal(
      { source_id: 'source-1', items: [{ url: 'https://example.test/a' }] },
      'va_ing_test',
    )).resolves.toEqual({ created: 1, failed: 0 });

    expect(ingestion.ingest).toHaveBeenCalledWith(
      expect.objectContaining({ channel: 'N8N', sourceId: 'source-1' }),
      { userId: 'user-1', requireWrite: true },
    );
    expect(accounts.recordIngestion).toHaveBeenCalledWith('account-1');
  });
});
