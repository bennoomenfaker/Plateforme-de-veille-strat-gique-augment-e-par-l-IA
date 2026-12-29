import { ClamAvService } from './clamav.service';

const enabled = Boolean(process.env.CLAMAV_TEST_HOST);
const describeIntegration = enabled ? describe : describe.skip;

/**
 * Intégration réelle; activée uniquement avec un clamd opérationnel.
 * EICAR est une chaîne de test standard inoffensive, pas un malware réel.
 */
describeIntegration('ClamAV réel — EICAR inoffensif', () => {
  jest.setTimeout(90_000);

  const service = new ClamAvService({
    CLAMAV_HOST: process.env.CLAMAV_TEST_HOST,
    CLAMAV_PORT: process.env.CLAMAV_TEST_PORT || '3310',
    CLAMAV_TIMEOUT_MS: process.env.CLAMAV_TEST_TIMEOUT_MS || '60000',
    CLAMAV_MAX_SCAN_BYTES: '52428800',
  } as NodeJS.ProcessEnv);

  it('détecte EICAR sans considérer le fichier comme sain', async () => {
    const eicar = Buffer.from(
      'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
      'ascii',
    );
    await expect(service.scanBuffer(eicar)).resolves.toMatchObject({
      status: 'INFECTED',
      reason: 'signature_detected',
    });
  });
});
