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

describe('AlertesService — diffusion idempotente des signaux faibles', () => {
  it('crée une alerte explicative une seule fois pour un signal multi-sources admissible', async () => {
    const persistedByKey = new Map<string, any>();
    const created: any[] = [];
    const signal = {
      id: 'weak-1',
      entity_name: 'Hydrogène',
      entity_type: 'TOPIC',
      score: 0.62,
      novelty_score: 0.71,
      growth_score: 0.66,
      cross_source_score: 0.8,
      frequency_score: 0.55,
      source_count: 3,
      mention_count: 5,
      first_seen_at: new Date('2026-12-20T00:00:00.000Z'),
      explanation: 'Sujet « Hydrogène » — en forte croissance.',
    };
    const prisma: any = {
      project: {
        findUnique: jest.fn().mockResolvedValue({ nom: 'Projet Hydrogène' }),
      },
      risk: { findMany: jest.fn().mockResolvedValue([]) },
      hypothesisEvaluation: { findMany: jest.fn().mockResolvedValue([]) },
      insight: { findMany: jest.fn().mockResolvedValue([]) },
      weakSignal: { findMany: jest.fn().mockResolvedValue([signal]) },
      projectHypothesis: { findMany: jest.fn().mockResolvedValue([]) },
      alert: {
        findFirst: jest
          .fn()
          .mockImplementation(({ where }: any) =>
            Promise.resolve(persistedByKey.get(where.dedup_key) ?? null),
          ),
        create: jest.fn().mockImplementation(({ data }: any) => {
          const row = { id: `alert-${created.length + 1}`, ...data };
          created.push(row);
          persistedByKey.set(data.dedup_key, row);
          return Promise.resolve(row);
        }),
      },
    };
    const service = new AlertesService(prisma, {
      sendAlertEmail: jest.fn(),
    } as any);

    const firstRun = await service.evaluateStrategicAlerts(
      'project-1',
      'user-1',
    );
    const secondRun = await service.evaluateStrategicAlerts(
      'project-1',
      'user-1',
    );

    expect(prisma.weakSignal.findMany).toHaveBeenCalledWith({
      where: {
        project_id: 'project-1',
        OR: [
            { independent_source_count: { gte: 2 } },
            { independent_source_count: null, source_count: { gte: 2 } },
          ],
        score: { gte: 0.5 },
          stale_since: null,
        review_status: { not: 'REJECTED' },
      },
    });
    expect(firstRun.created).toBe(1);
    expect(firstRun.alerts[0]).toMatchObject({
      userId: 'user-1',
      alert_type: 'WEAK_SIGNAL',
      source_entity_type: 'WEAK_SIGNAL',
      source_entity_id: 'weak-1',
      dedup_key: 'weak_signal:weak-1',
      explanation: {
        project_name: 'Projet Hydrogène',
        project_id: 'project-1',
        hypotheses: [],
        source_count: 3,
        evidence_count: signal.mention_count,
        weak_signal_factors: {
          score: 0.62,
          novelty_score: 0.71,
          growth_score: 0.66,
          cross_source_score: 0.8,
          frequency_score: 0.55,
          source_count: 3,
          mention_count: 5,
        },
      },
    });
    expect(firstRun.alerts[0].explanation.why).toContain(signal.explanation);
    expect(firstRun.alerts[0].explanation.why_weak_signal).toContain('Pourquoi « Hydrogène » est un signal faible');
    expect(firstRun.alerts[0].explanation.why_weak_signal).toContain('3 sources distinctes');
    expect(firstRun.alerts[0].explanation.severity_rationale).toContain('Sévérité WARNING');
    expect(secondRun.created).toBe(0);
    expect(prisma.alert.create).toHaveBeenCalledTimes(1);
  });

  it('relie un risque critique à ses hypothèses et axes persistés, sans en inventer', async () => {
    const created: any[] = [];
    const prisma: any = {
      project: { findUnique: jest.fn().mockResolvedValue({ nom: 'Projet Alpha' }) },
      risk: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'risk-1',
            title: 'Retard fournisseur',
            probability: 5,
            impact: 4,
            criticality: 20,
            validation_status: 'PROPOSED',
            evidence_ids: ['ev-1', 'ev-2'],
            hypothesis_ids: ['hyp-1', 'hyp-absente'],
            preventive_measures: null,
          },
        ]),
      },
      hypothesisEvaluation: { findMany: jest.fn().mockResolvedValue([]) },
      insight: { findMany: jest.fn().mockResolvedValue([]) },
      weakSignal: { findMany: jest.fn().mockResolvedValue([]) },
      projectHypothesis: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'hyp-1', content: 'Le fournisseur peut livrer à temps', axis: { name: 'Chaîne d’approvisionnement' } },
        ]),
      },
      alert: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(({ data }: any) => {
          const row = { id: 'alert-risk-1', ...data };
          created.push(row);
          return Promise.resolve(row);
        }),
      },
    };
    const service = new AlertesService(prisma, { sendAlertEmail: jest.fn() } as any);

    const result = await service.evaluateStrategicAlerts('project-1', 'user-1');

    expect(result.created).toBe(1);
    expect(created[0].explanation).toMatchObject({
      project_name: 'Projet Alpha',
      hypotheses: [
        { content: 'Le fournisseur peut livrer à temps', axis_name: 'Chaîne d’approvisionnement' },
      ],
      hypothesis_ids: ['hyp-1', 'hyp-absente'],
    });
    expect(created[0].explanation.severity_rationale).toContain('criticité 20/25');
    expect(created[0].explanation.severity_rationale).toContain('P5 × I4');
  });
});

describe('AlertesService — Phase 4 Lot 2 : cycle de vie', () => {
  function makeService(alert: any, project: any = { owner_user_id: 'owner-1', organisation_id: null }) {
    const state = { alert: { ...alert } };
    const prisma: any = {
      alert: {
        findFirst: jest.fn().mockResolvedValue(state.alert),
        findUnique: jest.fn().mockImplementation(() => Promise.resolve({ explanation: state.alert.explanation ?? {} })),
        update: jest.fn().mockImplementation(({ data }: any) => {
          Object.assign(state.alert, data);
          return Promise.resolve(state.alert);
        }),
      },
      project: { findUnique: jest.fn().mockResolvedValue(project) },
      membreOrganisation: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new AlertesService(prisma, { sendAlertEmail: jest.fn() } as any);
    return { service, prisma, state };
  }

  it('valide une alerte détectée et journalise l’historique', async () => {
    const { service, state } = makeService({ id: 'a1', projectId: 'p1', status: 'PENDING_REVIEW', explanation: {} });
    const updated: any = await service.transitionAlert('a1', 'p1', 'user-1', 'validate');
    expect(updated.status).toBe('VALIDATED');
    expect(updated.is_validated).toBe(true);
    expect((state.alert.explanation as any).history[0]).toMatchObject({ action: 'validate', to: 'VALIDATED', by: 'user-1' });
  });

  it('refuse un rejet sans motif', async () => {
    const { service } = makeService({ id: 'a1', projectId: 'p1', status: 'PENDING_REVIEW' });
    await expect(service.transitionAlert('a1', 'p1', 'user-1', 'dismiss')).rejects.toThrow(/motif/);
  });

  it('refuse toute transition sur une alerte clôturée', async () => {
    const { service } = makeService({ id: 'a1', projectId: 'p1', status: 'RESOLVED' });
    await expect(service.transitionAlert('a1', 'p1', 'user-1', 'validate')).rejects.toThrow(/clôturée/);
  });

  it('accuse réception et résout avec acteur et dates', async () => {
    const { service, state } = makeService({ id: 'a1', projectId: 'p1', status: 'NOTIFIED', explanation: {} });
    await service.transitionAlert('a1', 'p1', 'user-9', 'acknowledge');
    expect(state.alert.acknowledged_by).toBe('user-9');
    expect(state.alert.acknowledged_at).toBeInstanceOf(Date);
    await service.transitionAlert('a1', 'p1', 'user-9', 'resolve');
    expect(state.alert.status).toBe('RESOLVED');
    expect(state.alert.resolved_by).toBe('user-9');
  });

  it('affecte uniquement à un membre du projet ou au propriétaire', async () => {
    const ok = makeService({ id: 'a1', projectId: 'p1', status: 'DETECTED', explanation: {} });
    const upd: any = await ok.service.transitionAlert('a1', 'p1', 'user-1', 'assign', { assigned_to_id: 'owner-1' });
    expect(upd.assigned_to_id).toBe('owner-1');
    const ko = makeService({ id: 'a1', projectId: 'p1', status: 'DETECTED', explanation: {} });
    await expect(ko.service.transitionAlert('a1', 'p1', 'user-1', 'assign', { assigned_to_id: 'inconnu' })).rejects.toThrow(/ne fait pas partie/);
  });
});
