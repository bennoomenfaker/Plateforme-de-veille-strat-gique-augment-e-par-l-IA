import { Injectable, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { OrgAccessService } from '../common/org-access.service';
import { StorageService } from './storage.service';
import { StorageError, parseStorageReference } from './storage.types';

export type StorageAuditIssue =
  | 'invalid_reference'
  | 'provider_mismatch'
  | 'missing_file'
  | 'inaccessible'
  | 'size_mismatch'
  | 'sha256_mismatch'
  | 'metadata_mismatch'
  | 'orphan_object'
  | 'incomplete_object';

export interface StorageAuditItem {
  raw_item_id: string | null;
  project_id: string | null;
  source_type: string;
  reference_kind: 'minio' | 'local' | 'invalid' | 'none' | 'orphan';
  status: 'ok' | 'anomaly';
  issues: StorageAuditIssue[];
}

export interface StorageAuditReport {
  generated_at: string;
  read_only: true;
  scanned: number;
  with_reference: number;
  without_reference: number;
  ok: number;
  anomalies: number;
  orphan_objects: number;
  orphan_scan_available: boolean;
  by_issue: Record<string, number>;
  items: StorageAuditItem[];
}

/**
 * Audit en lecture seule des références de stockage des `RawItem`.
 *
 * - accepte les références `minio://…` et les chemins locaux historiques ;
 * - détecte les références invalides, fichiers absents/inaccessibles et
 *   métadonnées incohérentes (taille, SHA-256, fournisseur, clé) ;
 * - repère les objets sans RawItem sans retourner leur clé ;
 * - ne supprime ni ne modifie aucun fichier ou ligne ;
 * - ne renvoie jamais de chemin interne, de clé objet, de bucket ni de secret.
 */
@Injectable()
export class StorageReferenceAuditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  /** Audit d'un projet, après contrôle des droits de lecture. */
  async auditProject(
    projectId: string,
    userId: string,
  ): Promise<StorageAuditReport> {
    try {
      await this.orgAccess.assertProjectRead(projectId, userId);
    } catch {
      // Même réponse qu'un projet inexistant : pas d'oracle d'existence.
      throw new NotFoundException('Projet introuvable');
    }
    return this.audit({ projectId });
  }

  /** Audit global ou limité à un projet (usage interne / script local). */
  async audit(options: { projectId?: string } = {}): Promise<StorageAuditReport> {
    const rows = await this.prisma.rawItem.findMany({
      where: options.projectId ? { project_id: options.projectId } : undefined,
      select: {
        id: true,
        project_id: true,
        source_type: true,
        file_path: true,
        hash: true,
        metadata: true,
      },
      orderBy: { id: 'asc' },
    });

    const items: StorageAuditItem[] = [];
    let withReference = 0;
    let orphanCount = 0;
    let orphanScanAvailable = !(options.projectId && this.storage.provider === 'local');
    const referenced = new Set<string>();

    for (const row of rows) {
      if (!row.file_path) continue;
      withReference += 1;
      const referenceKind = this.kindOf(row.file_path);
      try {
        const parsed = parseStorageReference(row.file_path);
        if (
          parsed.provider === this.storage.provider &&
          (parsed.provider !== 'minio' || !parsed.bucket || parsed.bucket === this.storage.bucket)
        ) {
          referenced.add(parsed.key);
        }
      } catch {
        // L'anomalie sera détaillée par `inspect`.
      }
      const issues = await this.inspect(row);
      items.push({
        raw_item_id: row.id,
        project_id: row.project_id,
        source_type: row.source_type,
        reference_kind: referenceKind,
        status: issues.length === 0 ? 'ok' : 'anomaly',
        issues,
      });
    }

    // Les clés locales historiques ne portent pas toujours le projet. Une
    // recherche globale reste disponible via audit() sans projectId.
    if (orphanScanAvailable) {
      try {
        const listed = await this.storage.listObjects(
          options.projectId && this.storage.provider === 'minio' ? 'organizations' : undefined,
        );
        const projectNeedle = options.projectId
          ? `/projects/${this.safeSegment(options.projectId)}/documents/`
          : null;
        for (const object of listed) {
          if (projectNeedle && !object.key.includes(projectNeedle)) continue;
          if (referenced.has(object.key)) continue;

          orphanCount += 1;
          const issues: StorageAuditIssue[] = ['orphan_object'];
          if (object.size <= 0) issues.push('incomplete_object');
          let metadata;
          try {
            metadata = await this.storage.getMetadata(object.key);
          } catch {
            issues.push('inaccessible');
          }
          if (!metadata && !issues.includes('inaccessible')) {
            issues.push('inaccessible');
          } else if (metadata && metadata.size !== object.size) {
            issues.push('metadata_mismatch');
          }
          items.push({
            raw_item_id: null,
            project_id: options.projectId ?? null,
            source_type: 'STORAGE_ONLY',
            reference_kind: 'orphan',
            status: 'anomaly',
            issues,
          });
        }
      } catch {
        // Ne pas présenter l'absence d'orphelins comme une preuve si l'inventaire échoue.
        orphanScanAvailable = false;
      }
    }

    const byIssue: Record<string, number> = {};
    for (const item of items) {
      for (const issue of item.issues) {
        byIssue[issue] = (byIssue[issue] ?? 0) + 1;
      }
    }
    const anomalies = items.filter((item) => item.status === 'anomaly').length;

    return {
      generated_at: new Date().toISOString(),
      read_only: true,
      scanned: rows.length,
      with_reference: withReference,
      without_reference: rows.length - withReference,
      ok: items.length - anomalies,
      anomalies,
      orphan_objects: orphanCount,
      orphan_scan_available: orphanScanAvailable,
      by_issue: byIssue,
      items,
    };
  }

  private kindOf(reference: string): StorageAuditItem['reference_kind'] {
    try {
      const parsed = parseStorageReference(reference);
      return parsed.provider;
    } catch {
      return 'invalid';
    }
  }

  private safeSegment(value: string): string {
    return String(value)
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9._-]/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^[.-]+/, '')
      .slice(0, 80) || '_none';
  }

  private async inspect(
    row: {
      file_path: string | null;
      metadata: unknown;
    },
  ): Promise<StorageAuditIssue[]> {
    const reference = row.file_path as string;
    const issues: StorageAuditIssue[] = [];
    let parsed;
    try {
      parsed = parseStorageReference(reference);
    } catch {
      return ['invalid_reference'];
    }

    if (parsed.provider !== this.storage.provider) {
      return ['provider_mismatch'];
    }
    if (
      parsed.provider === 'minio' &&
      parsed.bucket &&
      parsed.bucket !== this.storage.bucket
    ) {
      return ['provider_mismatch'];
    }

    const metadata = (row.metadata ?? {}) as any;
    const storageMeta = metadata?.storage;
    if (
      storageMeta &&
      typeof storageMeta === 'object' &&
      storageMeta.provider &&
      storageMeta.provider !== parsed.provider
    ) {
      issues.push('metadata_mismatch');
    }
    if (
      storageMeta &&
      typeof storageMeta === 'object' &&
      storageMeta.key &&
      storageMeta.key !== parsed.key
    ) {
      issues.push('metadata_mismatch');
    }

    let read;
    try {
      read = await this.storage.download(parsed.key);
    } catch (error) {
      if (error instanceof StorageError) {
        if (error.code === 'NOT_FOUND') {
          issues.push('missing_file');
        } else if (error.code === 'INVALID_INPUT') {
          issues.push('invalid_reference');
        } else {
          issues.push('inaccessible');
        }
      } else {
        issues.push('inaccessible');
      }
      return Array.from(new Set(issues));
    }

    let size = 0;
    const hash = crypto.createHash('sha256');
    try {
      for await (const chunk of read.stream as AsyncIterable<Buffer>) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buffer.length;
        hash.update(buffer);
      }
    } catch {
      issues.push('inaccessible');
      return Array.from(new Set(issues));
    }
    const sha256 = hash.digest('hex');

    const expectedSize =
      typeof storageMeta?.size === 'number'
        ? storageMeta.size
        : typeof metadata?.size === 'number'
          ? metadata.size
          : null;
    if (expectedSize !== null && expectedSize !== size) {
      issues.push('size_mismatch');
    }

    const expectedSha =
      typeof storageMeta?.sha256 === 'string'
        ? storageMeta.sha256
        : typeof metadata?.pdf?.sha256 === 'string'
          ? metadata.pdf.sha256
          : null;
    if (expectedSha && expectedSha !== sha256) {
      issues.push('sha256_mismatch');
    }

    if (
      typeof metadata?.pdf?.filePath === 'string' &&
      metadata.pdf.filePath !== reference
    ) {
      issues.push('metadata_mismatch');
    }

    return Array.from(new Set(issues));
  }
}
