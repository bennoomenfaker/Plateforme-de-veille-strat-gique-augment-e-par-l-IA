import {
  ALERT_INDICATORS,
  ALERT_THRESHOLDS,
  AlertesService,
} from './alertes.service';

function buildHarness(enrichedItems: any[]) {
  const created: any[] = [];
  const prisma: any = {
    project: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'p-1',
          nom: 'Projet Alpha',
          owner_user_id: 'user-1',
          organisation_id: null,
        },
      ]),
    },
    membreOrganisation: { findFirst: jest.fn().mockResolvedValue(null) },
    enrichedItem: { findMany: jest.fn().mockResolvedValue(enrichedItems) },
    alert: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(({ data }: any) => {
        created.push(data);
        return Promise.resolve(data);
      }),
    },
    user: {
      findUnique: jest.fn().mockResolvedValue({ email: 'user@example.tn' }),
    },
  };
  const mailService: any = { sendAlertEmail: jest.fn().mockResolvedValue({}) };
  return { service: new AlertesService(prisma, mailService), prisma, created };
}

describe('AlertesService — P0.5 indicateurs et seuils explicites', () => {
  it('documente les seuils actuels en dur', () => {
    expect(ALERT_THRESHOLDS).toEqual({
      HIGH_SCORE: 0.8,
      RELEVANT_SUPPORTED: 0.6,
    });
  });

  it('identifie clairement les indicateurs non QCV dans les alertes', async () => {
    const { service, created } = buildHarness([
      {
        id: 'e-1',
        relevance_score: 0.9,
        hypothesis_impact: 'CONTRADICTED',
      },
      {
        id: 'e-2',
        relevance_score: 0.6,
        hypothesis_impact: 'SUPPORTED',
      },
      {
        id: 'e-3',
        relevance_score: 0.1,
        hypothesis_impact: 'OPEN',
      },
    ]);

    await service.checkAllAlerts();

    // e-1 : score élevé + hypothèse contredite ; e-2 : contenu pertinent ;
    // e-3 : aucune alerte.
    expect(created).toHaveLength(3);
    for (const alert of created) {
      expect(alert.message).toMatch(/indicateur :/);
      expect(alert.message).toMatch(/non QCV/);
    }
    const messages = created.map((a) => a.message).join('\n');
    expect(messages).toContain(ALERT_INDICATORS.HIGH_SCORE);
    expect(messages).toContain(ALERT_INDICATORS.CONTRADICTED);
    expect(messages).toContain(ALERT_INDICATORS.RELEVANT_SUPPORTED);
    // Les clés d'idempotence existantes sont conservées.
    expect(messages).toContain('[high_score:e-1]');
    expect(messages).toContain('[contradicted:e-1]');
    expect(messages).toContain('[relevant:e-2]');
  });

  it('ne recrée pas une alerte déjà présente (comportement préservé)', async () => {
    const { service, prisma, created } = buildHarness([
      { id: 'e-1', relevance_score: 0.9, hypothesis_impact: 'OPEN' },
    ]);
    prisma.alert.findFirst.mockResolvedValue({ id: 'existing' });

    await service.checkAllAlerts();

    expect(prisma.alert.create).not.toHaveBeenCalled();
    expect(created).toHaveLength(0);
  });
});
