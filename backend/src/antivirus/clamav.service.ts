import { Injectable, Logger, Optional } from '@nestjs/common';
import * as net from 'net';

export type AntivirusStatus =
  | 'CLEAN'
  | 'INFECTED'
  | 'SCAN_FAILED'
  | 'AV_UNAVAILABLE';

export interface AntivirusScanResult {
  status: AntivirusStatus;
  /** Nom de détection ClamAV seulement; ne pas retourner au client final. */
  signature?: string;
  reason?: string;
}

interface ClamAvSettings {
  host: string;
  port: number;
  timeoutMs: number;
  maxBytes: number;
  chunkBytes: number;
}

const DEFAULT_MAX_SCAN_BYTES = 50 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_CHUNK_BYTES = 64 * 1024;

function positiveInt(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

/**
 * Client minimal du protocole officiel clamd `INSTREAM`.
 * Aucun chemin client n'est transmis au démon : seuls les octets sont envoyés.
 * Toute panne, réponse ambigüe ou dépassement de limite est non-clean.
 */
@Injectable()
export class ClamAvService {
  private readonly logger = new Logger(ClamAvService.name);
  private readonly settings: ClamAvSettings;

  constructor(@Optional() env: NodeJS.ProcessEnv = process.env) {
    this.settings = {
      host: (env.CLAMAV_HOST || 'clamav').trim(),
      port: positiveInt(env.CLAMAV_PORT, 3310),
      timeoutMs: positiveInt(env.CLAMAV_TIMEOUT_MS, DEFAULT_TIMEOUT_MS),
      maxBytes: positiveInt(env.CLAMAV_MAX_SCAN_BYTES, DEFAULT_MAX_SCAN_BYTES),
      chunkBytes: positiveInt(env.CLAMAV_CHUNK_BYTES, DEFAULT_CHUNK_BYTES),
    };
  }

  async scanBuffer(buffer: Buffer): Promise<AntivirusScanResult> {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      return { status: 'SCAN_FAILED', reason: 'empty_or_invalid_input' };
    }
    if (buffer.length > this.settings.maxBytes) {
      return { status: 'SCAN_FAILED', reason: 'scan_size_limit_exceeded' };
    }

    return new Promise<AntivirusScanResult>((resolve) => {
      const socket = net.createConnection({
        host: this.settings.host,
        port: this.settings.port,
      });
      let connected = false;
      let settled = false;
      let response = Buffer.alloc(0);
      const timer = setTimeout(() => {
        finish({
          status: connected ? 'SCAN_FAILED' : 'AV_UNAVAILABLE',
          reason: 'scan_timeout',
        });
      }, this.settings.timeoutMs);
      socket.setNoDelay(true);

      const finish = (result: AntivirusScanResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        if (result.status !== 'CLEAN') {
          this.logger.warn(`ClamAV: ${result.status} (${result.reason ?? 'no detail'})`);
        }
        resolve(result);
      };

      socket.on('connect', () => {
        connected = true;
        void this.sendStream(socket, buffer).catch(() => {
          finish({ status: 'SCAN_FAILED', reason: 'stream_write_failed' });
        });
      });

      socket.on('data', (chunk: Buffer) => {
        response = Buffer.concat([response, chunk]);
        if (response.length > 8 * 1024) {
          finish({ status: 'SCAN_FAILED', reason: 'oversized_daemon_response' });
        }
      });

      socket.on('end', () => finish(this.parseResponse(response)));
      socket.on('error', () => {
        finish({
          status: connected ? 'SCAN_FAILED' : 'AV_UNAVAILABLE',
          reason: connected ? 'connection_lost_during_scan' : 'connect_failed',
        });
      });
      socket.on('close', () => {
        if (!settled) {
          finish({
            status: connected ? 'SCAN_FAILED' : 'AV_UNAVAILABLE',
            reason: 'daemon_closed_connection',
          });
        }
      });
    });
  }

  private async sendStream(socket: net.Socket, buffer: Buffer): Promise<void> {
    await this.write(socket, Buffer.from('zINSTREAM\0', 'ascii'));
    for (let offset = 0; offset < buffer.length; offset += this.settings.chunkBytes) {
      const chunk = buffer.subarray(
        offset,
        Math.min(offset + this.settings.chunkBytes, buffer.length),
      );
      const size = Buffer.allocUnsafe(4);
      size.writeUInt32BE(chunk.length, 0);
      await this.write(socket, size);
      await this.write(socket, chunk);
    }
    await this.write(socket, Buffer.alloc(4));
    socket.end();
  }

  private write(socket: net.Socket, buffer: Buffer): Promise<void> {
    return new Promise((resolve, reject) => {
      try {
        socket.write(buffer, (error?: Error | null) =>
          error ? reject(error) : resolve(),
        );
      } catch (error) {
        reject(error);
      }
    });
  }

  private parseResponse(raw: Buffer): AntivirusScanResult {
    const response = raw.toString('utf8').replace(/[\0\r\n]+$/g, '').trim();
    if (/^stream:\s*OK$/i.test(response)) return { status: 'CLEAN' };

    const infected = /^stream:\s*(.+?)\s+FOUND$/i.exec(response);
    if (infected) {
      return {
        status: 'INFECTED',
        signature: infected[1].slice(0, 200),
        reason: 'signature_detected',
      };
    }

    if (!response || /\bERROR\b/i.test(response)) {
      return { status: 'SCAN_FAILED', reason: 'daemon_scan_error' };
    }
    return { status: 'SCAN_FAILED', reason: 'unexpected_daemon_response' };
  }
}
