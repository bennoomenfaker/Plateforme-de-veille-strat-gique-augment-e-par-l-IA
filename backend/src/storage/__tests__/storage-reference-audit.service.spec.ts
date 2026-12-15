import { NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import { Readable } from 'stream';
import { StorageReferenceAuditService } from '../storage-reference-audit.service';
import { StorageError } from '../storage.types';

function row(overrides: Record<string, any> = {}) {
  const body = Buffer.from('%PDF-1.7 contenu de test');
  const sha256 = crypto.createHash('sha256').update(body).digest('hex');
  const reference =
    'minio://veilleai-documents/organizations/org-A/projects/project-A/documents/doc/doc.pdf';
  return {
    body,
    sha256,
    reference,
    row: {
      id: 'raw-1',
      project_id: 'project-A',
      source_type: 'UPLOAD',
      file_path: reference,
      hash: sha256,
      metadata: {
        originalName: 'doc.pdf',
        storage: {
          provider: 'minio',
          bucket: 'veilleai-documents',
          key: 'organizations/org-A/projects/project-A/documents/doc/doc.pdf',
          sha256,
          size: body.length,
        },
        pdf: { filePath: reference, sha256 },
      },
      ...overrides,
    },
  };
}

describe('StorageReferenceAuditService — audit en lecture seule', () => {
  let prisma: any;
  let storage: any;
  let orgAccess: any;
  let service: StorageReferenceAuditService;

  beforeEach(() => {
    prisma = { rawItem: { findMany: jest.fn().mockResolvedValue([]) } };
    storage = {
      provider: 'minio',
      bucket: 'veilleai-documents',
      maxObjectBytes: 50 * 1024 * 1024,
      download: jest.fn(),
      delete: jest.fn(),
    };
    orgAccess = { assertProjectRead: jest.fn().mockResolvedValue(undefined) };
    service = new StorageReferenceAuditService(prisma, storage, orgAccess);
  });

  it('valide une référence MinIO cohérente sans exposer chemin, clé ou bucket', async () => {
    const { body, row: raw } = row();
    prisma.rawItem.findMany.mockResolvedValue([raw]);
    storage.download.mockResolvedValue({
      stream: Readable.from(body),
      size: body.length,
      contentType: 'application/pdf',
    });

    const report = await service.auditProject('project-A', 'user-A');

    expect(report).toMatchObject({
      read_only: true,
      scanned: 1,
      with_reference: 1,
      without_reference: 0,
      ok: 1,
      anomalies: 0,
    });
    expect(report.items[0]).toMatchObject({
      raw_item_id: 'raw-1',
      reference_kind: 'minio',
      status: 'ok',
      issues: [],
    });
    expect(JSON.stringify(report)).not.toMatch(
      /minio:\/\/|organizations\/|veilleai-documents|doc\.pdf/,
    );
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it('détecte un fichier absent sans le supprimer', async () => {
    const { row: raw } = row();
    prisma.rawItem.findMany.mockResolvedValue([raw]);
    storage.download.mockRejectedValue(
      new StorageError('NOT_FOUND', 'absent'),
    );

    const report = await service.audit();

    expect(report.anomalies).toBe(1);
    expect(report.by_issue.missing_file).toBe(1);
    expect(report.items[0].issues).toEqual(['missing_file']);
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it('signale un stockage indisponible comme inaccessible', async () => {
    const { row: raw } = row();
    prisma.rawItem.findMany.mockResolvedValue([raw]);
    storage.download.mockRejectedValue(
      new StorageError('UNAVAILABLE', 'MinIO injoignable'),
    );

    const report = await service.audit();

    expect(report.items[0].issues).toEqual(['inaccessible']);
  });

  it('refuse une référence invalide', async () => {
    const { row: raw } = row({
      file_path: 'minio://bucket/../secret.pdf',
    });
    prisma.rawItem.findMany.mockResolvedValue([raw]);

    const report = await service.audit();

    expect(report.items[0].reference_kind).toBe('invalid');
    expect(report.items[0].issues).toEqual(['invalid_reference']);
    expect(storage.download).not.toHaveBeenCalled();
  });

  it('détecte les incohérences de taille, SHA-256 et métadonnées', async () => {
    const { body, row: raw } = row();
    raw.metadata.storage.sha256 = 'b'.repeat(64);
    raw.metadata.storage.size = body.length + 10;
    raw.metadata.storage.key = 'organizations/org-B/autre.pdf';
    raw.metadata.pdf.filePath = 'uploads/pdfs/autre.pdf';
    prisma.rawItem.findMany.mockResolvedValue([raw]);
    storage.download.mockResolvedValue({
      stream: Readable.from(body),
      size: body.length,
      contentType: 'application/pdf',
    });

    const report = await service.audit();

    expect(report.items[0].issues).toEqual(
      expect.arrayContaining([
        'sha256_mismatch',
        'size_mismatch',
        'metadata_mismatch',
      ]),
    );
  });

  it('signale une référence d’un autre fournisseur ou bucket', async () => {
    const { row: localRaw } = row({ file_path: 'uploads/pdfs/x.pdf' });
    const { row: bucketRaw } = row({
      id: 'raw-2',
      file_path: 'minio://autre-bucket/key.pdf',
    });
    prisma.rawItem.findMany.mockResolvedValue([localRaw, bucketRaw]);

    const report = await service.audit();

    expect(report.items.map((item) => item.issues)).toEqual([
      ['provider_mismatch'],
      ['provider_mismatch'],
    ]);
    expect(storage.download).not.toHaveBeenCalled();
  });

  it('ignore les RawItem sans référence et ne modifie rien', async () => {
    const { row: raw } = row({ id: 'raw-sans-fichier', file_path: null });
    prisma.rawItem.findMany.mockResolvedValue([raw]);

    const report = await service.audit();

    expect(report).toMatchObject({
      scanned: 1,
      with_reference: 0,
      without_reference: 1,
      items: [],
    });
    expect(prisma.rawItem).not.toHaveProperty('delete');
    expect(prisma.rawItem).not.toHaveProperty('update');
  });

  it('refuse un projet d’un autre tenant (404)', async () => {
    orgAccess.assertProjectRead.mockRejectedValue(new Error('interdit'));
    await expect(
      service.auditProject('project-B', 'user-A'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.rawItem.findMany).not.toHaveBeenCalled();
  });
});
