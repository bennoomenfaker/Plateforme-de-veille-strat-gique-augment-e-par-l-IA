import * as net from 'net';
import { ClamAvService } from './clamav.service';

async function fakeClamd(reply: string, options: { close?: boolean } = {}) {
  const server = net.createServer((socket) => {
    socket.on('end', () => {
      if (options.close) return;
      socket.end(`${reply}\0`);
    });
    socket.resume();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as net.AddressInfo;
  return {
    port: address.port,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

describe('ClamAvService — protocole INSTREAM', () => {
  it('ne renvoie CLEAN que sur la réponse explicite stream: OK', async () => {
    const daemon = await fakeClamd('stream: OK');
    try {
      const service = new ClamAvService({
        CLAMAV_HOST: '127.0.0.1',
        CLAMAV_PORT: String(daemon.port),
        CLAMAV_TIMEOUT_MS: '3000',
      } as NodeJS.ProcessEnv);
      await expect(service.scanBuffer(Buffer.from('%PDF-1.7 safe fixture'))).resolves.toEqual({
        status: 'CLEAN',
      });
    } finally {
      await daemon.close();
    }
  });

  it('renvoie INFECTED sur FOUND sans stocker ni exécuter le contenu', async () => {
    const daemon = await fakeClamd('stream: Eicar-Signature FOUND');
    try {
      const service = new ClamAvService({
        CLAMAV_HOST: '127.0.0.1',
        CLAMAV_PORT: String(daemon.port),
      } as NodeJS.ProcessEnv);
      await expect(service.scanBuffer(Buffer.from('harmless protocol fixture'))).resolves.toMatchObject({
        status: 'INFECTED',
        reason: 'signature_detected',
      });
    } finally {
      await daemon.close();
    }
  });

  it('renvoie SCAN_FAILED sur une erreur ou une réponse inconnue', async () => {
    for (const reply of ['stream: ERROR', 'unexpected']) {
      const daemon = await fakeClamd(reply);
      try {
        const service = new ClamAvService({
          CLAMAV_HOST: '127.0.0.1',
          CLAMAV_PORT: String(daemon.port),
        } as NodeJS.ProcessEnv);
        await expect(service.scanBuffer(Buffer.from('fixture'))).resolves.toMatchObject({
          status: 'SCAN_FAILED',
        });
      } finally {
        await daemon.close();
      }
    }
  });

  it('renvoie AV_UNAVAILABLE si aucun daemon n’écoute', async () => {
    const probe = net.createServer();
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const port = (probe.address() as net.AddressInfo).port;
    await new Promise<void>((resolve) => probe.close(() => resolve()));

    const service = new ClamAvService({
      CLAMAV_HOST: '127.0.0.1',
      CLAMAV_PORT: String(port),
      CLAMAV_TIMEOUT_MS: '1000',
    } as NodeJS.ProcessEnv);
    await expect(service.scanBuffer(Buffer.from('fixture'))).resolves.toMatchObject({
      status: 'AV_UNAVAILABLE',
    });
  });
});
