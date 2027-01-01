import { NotificationsService } from '../notifications.service';

describe('Préférences : fréquence et synthèse', () => {
  const service = new NotificationsService({} as any);
  const pref = { emailEnabled: true, digestEnabled: true, frequency: 'DAILY', minSeverity: 'HIGH' };

  it('diffère l’e-mail immédiat, sauf critique', () => {
    expect(service.shouldNotify(pref, { channel: 'email', severity: 'HIGH' })).toBe(false);
    expect(service.shouldNotify(pref, { channel: 'email', severity: 'CRITICAL' })).toBe(true);
  });

  it('n’empêche pas la synthèse par la sévérité minimale', () => {
    expect(service.shouldNotify(pref, { channel: 'email', severity: 'INFO', type: 'DIGEST' })).toBe(true);
    expect(service.shouldNotify({ ...pref, emailEnabled: false }, { channel: 'email', type: 'DIGEST' })).toBe(false);
  });
});
