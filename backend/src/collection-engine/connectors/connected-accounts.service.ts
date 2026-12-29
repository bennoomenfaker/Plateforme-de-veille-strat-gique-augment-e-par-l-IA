/**
 * Comptes connectés externes (CH-1) : n8n/webhooks, relais Feedly ou
 * Google Alerts poussés par un workflow, adaptateur Hexabot.
 *
 * Chaque compte connecté appartient à un utilisateur (scoping tenant via
 * `user_id`) et porte :
 *  - un jeton d'ingestion (`webhook_token`, retourné une seule fois à la
 *    création puis stocké chiffré — jamais reluisible en clair) ;
 *  - un secret optionnel chiffré au repos avec le même chiffreur AES-256-GCM
 *    que les secrets de sources API (`common/source-secrets`) ;
 *  - un état d'activation/révocation et un journal minimal de la dernière
 *    ingestion (compteurs + horodatage, aucun contenu d'item journalisé).
 *
 * Aucun outil externe n'accède à la base : l'authentification des pushes se
 * fait par ce jeton, vérifié côté VeilleAI avant normalisation.
 */
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import {
  assertSecretsCipherForWrite,
  decryptApiSecret,
  encryptApiSecret,
  isSecretEnvelope,
  resolveSecretsCipher,
} from '../../common/source-secrets';
import { sanitizeText } from '../../common/sanitize-error';
import type { ExternalIngestionChannel } from './external-ingestion.service';

export type ConnectedAccountProvider =
  | 'N8N'
  | 'FEEDLY'
  | 'GOOGLE_ALERTS'
  | 'HEXABOT'
  | 'GENERIC_WEBHOOK';

export interface ConnectedAccountView {
  id: string;
  provider: ConnectedAccountProvider;
  label: string;
  channel: ExternalIngestionChannel;
  is_active: boolean;
  has_secret: boolean;
  last_ingestion_at: string | null;
  ingestion_count: number;
  created_at: string;
  updated_at: string;
}

const PROVIDER_CHANNEL: Record<ConnectedAccountProvider, ExternalIngestionChannel> = {
  N8N: 'N8N',
  FEEDLY: 'FEEDLY_RELAY',
  GOOGLE_ALERTS: 'GOOGLE_ALERTS_RELAY',
  HEXABOT: 'HEXABOT',
  GENERIC_WEBHOOK: 'WEBHOOK',
};

/** Préfixe des jetons d'ingestion (reconnaissance + rotation lisible). */
const TOKEN_PREFIX = 'va_ing_';

@Injectable()
export class ConnectedAccountsService {
  private readonly logger = new Logger(ConnectedAccountsService.name);

  constructor(private readonly prisma: PrismaService) {}

  private toView(row: any): ConnectedAccountView {
    return {
      id: row.id,
      provider: row.provider,
      label: row.label,
      channel: PROVIDER_CHANNEL[row.provider as ConnectedAccountProvider] ?? 'WEBHOOK',
      is_active: row.is_active,
      has_secret: isSecretEnvelope(row.secret_encrypted),
      last_ingestion_at: row.last_ingestion_at?.toISOString() ?? null,
      ingestion_count: row.ingestion_count ?? 0,
      created_at: row.created_at.toISOString(),
      updated_at: row.updated_at.toISOString(),
    };
  }

  /** Liste les comptes connectés de l'utilisateur (sans aucun secret). */
  async list(userId: string): Promise<ConnectedAccountView[]> {
    const rows = await (this.prisma as any).connectedAccount.findMany({
      where: { user_id: userId },
      orderBy: { created_at: 'desc' },
    });
    return rows.map((r: any) => this.toView(r));
  }

  /**
   * Crée un compte connecté et retourne le jeton d'ingestion **une seule
   * fois**. Seul son hash SHA-256 est conservé en base ; le secret optionnel
   * est chiffré au repos (fail-closed en production si la clé manque).
   */
  async create(
    userId: string,
    input: { provider: ConnectedAccountProvider; label: string; secret?: string | null },
  ): Promise<{ account: ConnectedAccountView; webhook_token: string }> {
    const label = sanitizeText(String(input?.label ?? '')).trim();
    if (!label) throw new BadRequestException('label requis');
    if (!(input.provider in PROVIDER_CHANNEL)) {
      throw new BadRequestException(`provider inconnu : ${input.provider}`);
    }

    const id = crypto.randomUUID();
    const token = TOKEN_PREFIX + crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

    let secretEncrypted: any = null;
    if (input.secret && String(input.secret).trim()) {
      const cipher = assertSecretsCipherForWrite(resolveSecretsCipher());
      if (cipher) {
        secretEncrypted = encryptApiSecret(cipher, id, {
          apiKey: String(input.secret),
        });
      } else {
        // Hors production uniquement (le garde-fou ci-dessus lève en prod) :
        // on refuse plutôt que de stocker en clair, même en développement.
        throw new BadRequestException(
          'Chiffrement des secrets non configuré : définir VEILLE_SECRETS_MASTER_KEY',
        );
      }
    }

    const row = await (this.prisma as any).connectedAccount.create({
      data: {
        id,
        user_id: userId,
        provider: input.provider,
        label,
        token_hash: tokenHash,
        secret_encrypted: secretEncrypted,
        is_active: true,
      },
    });
    this.logger.log(`Compte connecté créé (${input.provider}, utilisateur ${userId})`);
    return { account: this.toView(row), webhook_token: token };
  }

  /** Active/désactive un compte (révocation douce, le jeton reste invalide tant qu'inactif). */
  async setActive(userId: string, accountId: string, active: boolean): Promise<ConnectedAccountView> {
    const row = await this.getOwned(userId, accountId);
    const updated = await (this.prisma as any).connectedAccount.update({
      where: { id: row.id },
      data: { is_active: active },
    });
    return this.toView(updated);
  }

  /** Régénère le jeton d'ingestion (l'ancien cesse immédiatement de fonctionner). */
  async rotateToken(
    userId: string,
    accountId: string,
  ): Promise<{ account: ConnectedAccountView; webhook_token: string }> {
    const row = await this.getOwned(userId, accountId);
    const token = TOKEN_PREFIX + crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const updated = await (this.prisma as any).connectedAccount.update({
      where: { id: row.id },
      data: { token_hash: tokenHash, is_active: true },
    });
    return { account: this.toView(updated), webhook_token: token };
  }

  /** Supprime définitivement le compte connecté et son jeton. */
  async remove(userId: string, accountId: string): Promise<{ deleted: true }> {
    const row = await this.getOwned(userId, accountId);
    await (this.prisma as any).connectedAccount.delete({ where: { id: row.id } });
    return { deleted: true };
  }

  /**
   * Authentifie un push externe par son jeton : retourne le compte actif
   * correspondant, ou `null` (comparaison à temps constant sur le hash).
   */
  async authenticateToken(token: string): Promise<any | null> {
    if (!token?.startsWith(TOKEN_PREFIX)) return null;
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const row = await (this.prisma as any).connectedAccount.findUnique({
      where: { token_hash: tokenHash },
    });
    if (!row || !row.is_active) return null;
    const expected = Buffer.from(row.token_hash, 'hex');
    const provided = Buffer.from(tokenHash, 'hex');
    if (expected.length !== provided.length || !crypto.timingSafeEqual(expected, provided)) {
      return null;
    }
    return row;
  }

  /** Déchiffre le secret optionnel d'un compte (usage interne d'ingestion). */
  decryptSecret(row: any): string | null {
    if (!isSecretEnvelope(row?.secret_encrypted)) return null;
    const cipher = resolveSecretsCipher();
    if (!cipher) return null;
    try {
      return decryptApiSecret(cipher, row.secret_encrypted, row.id).apiKey ?? null;
    } catch {
      return null;
    }
  }

  /** Journal minimal d'ingestion : compteur + horodatage, sans contenu. */
  async recordIngestion(accountId: string): Promise<void> {
    await (this.prisma as any).connectedAccount.update({
      where: { id: accountId },
      data: {
        last_ingestion_at: new Date(),
        ingestion_count: { increment: 1 },
      },
    }).catch(() => undefined);
  }

  private async getOwned(userId: string, accountId: string): Promise<any> {
    const row = await (this.prisma as any).connectedAccount.findUnique({
      where: { id: accountId },
    });
    if (!row) throw new NotFoundException('Compte connecté introuvable');
    if (row.user_id !== userId) {
      throw new ForbiddenException('Compte connecté hors périmètre');
    }
    return row;
  }
}
