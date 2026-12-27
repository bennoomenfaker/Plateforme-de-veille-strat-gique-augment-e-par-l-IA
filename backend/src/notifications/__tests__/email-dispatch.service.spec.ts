import { EmailDispatchService } from '../email-dispatch.service';

function makeService(opts: { pref?: any; existingSent?: boolean; sendFails?: boolean } = {}) {
  const deliveries: any[] = [];
  const sent: any[] = [];
  const prisma: any = {
    deliveryHistory: {
      findFirst: jest.fn().mockImplementation(({ where }: any) =>
        Promise.resolve(
          opts.existingSent && where.status === 'SENT_TO_PROVIDER'
            ? { id: 'd-existing' }
            : deliveries.find((d) => d.dedup_key === where.dedup_key && d.status === where.status) ?? null,
        ),
      ),
      create: jest.fn().mockImplementation(({ data }: any) => {
        const row = { id: `d-${deliveries.length + 1}`, ...data };
        deliveries.push(row);
        return Promise.resolve(row);
      }),
    },
  };
  const notifications: any = {
    getPreferences: jest.fn().mockResolvedValue(opts.pref ?? null),
    shouldNotify: jest.fn().mockImplementation((pref: any, o: any) => {
      if (!pref) return true;
      if (o.channel === 'email' && pref.emailEnabled === false) return false;
      return true;
    }),
  };
  const sendRaw = jest.fn().mockImplementation((mail: any) => {
    if (opts.sendFails) return Promise.reject(new Error('SMTP indisponible'));
    sent.push(mail);
    return Promise.resolve({});
  });
  const service = new EmailDispatchService(prisma, notifications, sendRaw);
  return { service, prisma, notifications, sendRaw, deliveries, sent };
}

const baseInput = {
  to: 'analyste@example.test',
  recipientId: 'u1',
  projectName: 'Projet Hydrogène',
  projectId: 'p1',
  alertId: 'a1',
  title: 'Risque critique détecté',
  alertType: 'RISK_CRITICAL',
  severity: 'CRITICAL',
  summary: 'Criticité 20/25.',
  whyItMatters: 'Impact élevé sur les hypothèses.',
  evidenceCount: 4,
  sourceCount: 3,
  suggestedAction: 'Valider le risque.',
  dedupKey: 'email:a1:u1',
};

describe('EmailDispatchService — Phase 4 Lot 4', () => {
  it('construit un e-mail HTML + texte avec preuves, sources et action', () => {
    const { service } = makeService();
    const mail = service.buildStrategicAlertEmail(baseInput);
    expect(mail.subject).toContain('RISK_CRITICAL');
    expect(mail.html).toContain('Risque critique détecté');
    expect(mail.html).toContain('Pourquoi cette alerte compte');
    expect(mail.html).toContain('4');
    expect(mail.html).toContain('Voir l&#x27;alerte'.replace('&#x27;', "'"));
    expect(mail.text).toContain('Risque critique détecté');
    expect(mail.text).toContain('Sources distinctes : 3');
    // Honnêteté : jamais « livré ».
    expect(mail.text).not.toContain('livré');
  });

  it('envoie et trace SENT_TO_PROVIDER (jamais livré)', async () => {
    const { service, deliveries, sent } = makeService();
    const res = await service.dispatchStrategicAlert(baseInput);
    expect(res.status).toBe('SENT_TO_PROVIDER');
    expect(sent).toHaveLength(1);
    expect(deliveries[0]).toMatchObject({ status: 'SENT_TO_PROVIDER', channel: 'EMAIL', dedup_key: 'email:a1:u1' });
    expect(deliveries[0].status).not.toBe('DELIVERED');
  });

  it('refuse un doublon déjà envoyé avec la même clé', async () => {
    const { service, sendRaw } = makeService({ existingSent: true });
    const res = await service.dispatchStrategicAlert(baseInput);
    expect(res.status).toBe('DUPLICATE_SKIPPED');
    expect(sendRaw).not.toHaveBeenCalled();
  });

  it('respecte les préférences e-mail désactivées', async () => {
    const { service, sendRaw } = makeService({ pref: { emailEnabled: false, minSeverity: 'INFO' } });
    const res = await service.dispatchStrategicAlert(baseInput);
    expect(res.status).toBe('SKIPPED_PREFERENCE');
    expect(sendRaw).not.toHaveBeenCalled();
  });

  it('trace l’échec SMTP en FAILED avec le message d’erreur', async () => {
    const { service, deliveries } = makeService({ sendFails: true });
    const res = await service.dispatchStrategicAlert(baseInput);
    expect(res.status).toBe('FAILED');
    expect(res.error).toContain('SMTP');
    expect(deliveries[0]).toMatchObject({ status: 'FAILED' });
    expect(deliveries[0].error_message).toContain('SMTP');
  });
});
