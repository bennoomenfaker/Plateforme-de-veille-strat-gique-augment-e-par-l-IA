import { ExternalIngestionService } from '../external-ingestion.service';
import { ConnectedAccountsService } from '../connected-accounts.service';
import * as crypto from 'crypto';

const SOURCE_ID = '33333333-3333-4333-8333-333333333333';
const PLAN_ID = '44444444-4444-4444-8444-444444444444';
const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '55555555-5555-4555-8555-555555555555';

function makeSource() {
  return {
    id: SOURCE_ID,
    source_type: 'RSS',
    source_label: 'Flux partenaire',
    source_url: 'https://partner.example/feed.xml',
    collection_plan_id: PLAN_ID,
    collection_plan: {
      id: PLAN_ID,
      hypothesis: { axis: { objective: { project_id: PROJECT_ID } } },
    },
  };
}

describe('ExternalIngestionService — normalisation CH-1', () => {
  let created: any[];
  let existingByHash: Map<string, any>;
  let service: ExternalIngestionService;

  beforeEach(() => {
    created = [];
    existingByHash = new Map();
    const prisma: any = {
      collectionPlanSource: {
        findUnique: jest.fn().mockResolvedValue(makeSource()),
      },
      rawItem: {
        findUnique: jest.fn(async ({ where }: any) => {
          return existingByHash.get(where.project_id_hash.hash) ?? null;
        }),
        create: jest.fn(async ({ data }: any) => {
          const row = { id: crypto.randomUUID(), ...data };
          created.push(row);
          existingByHash.set(data.hash, row);
          return row;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const row =
            created.find((r) => r.id === where.id) ??
            [...existingByHash.values()].find((r) => r.id === where.id);
          if (!row) throw new Error(`update inconnu: ${where.id}`);
          Object.assign(row, data);
          return row;
        }),
      },
    };
    const orgAccess: any = {
      assertProjectRead: jest.fn().mockResolvedValue(undefined),
      assertProjectWrite: jest.fn().mockResolvedValue(undefined),
    };
    service = new ExternalIngestionService(prisma, orgAccess);
  });

  it('normalise, persiste avec métadonnées de traçabilité et déduplique un repush', async () => {
    const input = {
      channel: 'N8N' as const,
      sourceId: SOURCE_ID,
      connectedAccountId: 'account-1',
      correlationId: 'corr-1',
      items: [
        {
          url: 'https://Example.com/Article?utm_source=n8n',
          title: '  Article partenaire  ',
          content: 'Contenu normalisé',
          published_at: '2026-12-20T10:00:00.000Z',
          external_id: 'n8n-42',
        },
      ],
    };

    const first = await service.ingest(input, { userId: USER_ID, requireWrite: false });
    expect(first.created).toBe(1);
    expect(first.duplicates).toBe(0);
    expect(created).toHaveLength(1);
    expect(created[0].project_id).toBe(PROJECT_ID);
    expect(created[0].collection_plan_id).toBe(PLAN_ID);
    expect(created[0].metadata.ingestion.channel).toBe('N8N');
    expect(created[0].metadata.ingestion.connected_account_id).toBe('account-1');
    expect(created[0].metadata.canonical_url).toBeTruthy();
    expect(created[0].metadata.content_sha256).toBeTruthy();
    expect(created[0].hash).toMatch(/^[0-9a-f]{64}$/);

    const second = await service.ingest(input, { userId: USER_ID, requireWrite: false });
    expect(second.created).toBe(0);
    expect(second.duplicates).toBe(1);
    expect(created).toHaveLength(1);
  });

  it('met à jour l’occurrence quand le contenu change', async () => {
    const base = {
      channel: 'WEBHOOK' as const,
      sourceId: SOURCE_ID,
      items: [{ url: 'https://example.com/a', content: 'v1', external_id: 'x1' }],
    };
    await service.ingest(base, { userId: USER_ID, requireWrite: false });
    const result = await service.ingest(
      { ...base, items: [{ url: 'https://example.com/a', content: 'v2 corrigée', external_id: 'x1' }] },
      { userId: USER_ID, requireWrite: false },
    );
    expect(result.updated).toBe(1);
    expect(created).toHaveLength(1);
    expect(created[0].content_raw).toBe('v2 corrigée');
  });

  it('rejette un lot vide et un item sans URL sans persister', async () => {
    await expect(
      service.ingest(
        { channel: 'WEBHOOK', sourceId: SOURCE_ID, items: [] },
        { userId: USER_ID, requireWrite: false },
      ),
    ).rejects.toThrow();

    const result = await service.ingest(
      { channel: 'WEBHOOK', sourceId: SOURCE_ID, items: [{ url: '' }] },
      { userId: USER_ID, requireWrite: false },
    );
    expect(result.failed).toBe(1);
    expect(created).toHaveLength(0);
  });
});

describe('ConnectedAccountsService — jetons CH-1', () => {
  it('crée un compte, ne stocke que le hash du jeton et authentifie le push', async () => {
    const rows = new Map<string, any>();
    const prisma: any = {
      connectedAccount: {
        create: jest.fn(async ({ data }: any) => {
          const row = {
            ...data,
            created_at: new Date(),
            updated_at: new Date(),
            last_ingestion_at: null,
            ingestion_count: 0,
          };
          rows.set(row.id, row);
          return row;
        }),
        findUnique: jest.fn(async ({ where }: any) => {
          if (where.id) return rows.get(where.id) ?? null;
          if (where.token_hash) {
            return [...rows.values()].find((r) => r.token_hash === where.token_hash) ?? null;
          }
          return null;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const row = rows.get(where.id);
          Object.assign(row, data);
          return row;
        }),
      },
    };
    const service = new ConnectedAccountsService(prisma);

    const { account, webhook_token } = await service.create(USER_ID, {
      provider: 'N8N',
      label: 'Workflow veille Gmail',
    });
    expect(webhook_token.startsWith('va_ing_')).toBe(true);
    const stored = rows.get(account.id);
    expect(stored.token_hash).not.toContain(webhook_token);
    expect(stored.token_hash).toMatch(/^[0-9a-f]{64}$/);

    const authed = await service.authenticateToken(webhook_token);
    expect(authed?.id).toBe(account.id);

    await service.setActive(USER_ID, account.id, false);
    expect(await service.authenticateToken(webhook_token)).toBeNull();
  });

  it('refuse l’accès à un compte d’un autre utilisateur', async () => {
    const rows = new Map<string, any>();
    const prisma: any = {
      connectedAccount: {
        findUnique: jest.fn(async ({ where }: any) => rows.get(where.id) ?? null),
      },
    };
    rows.set('acc-1', { id: 'acc-1', user_id: 'autre-utilisateur' });
    const service = new ConnectedAccountsService(prisma);
    await expect(service.setActive(USER_ID, 'acc-1', false)).rejects.toThrow();
  });
});
