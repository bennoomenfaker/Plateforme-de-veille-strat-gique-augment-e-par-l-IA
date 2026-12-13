import { BadRequestException, NotFoundException } from '@nestjs/common';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PassThrough, Readable } from 'stream';
import { UploadService } from '../upload.service';
import { fakeDocumentExtractor } from '../../pdf-extraction/__tests__/fake-extractor';

/**
 * Upload et restitution des documents avec le stockage objet.
 *
 * Vérifie les règles qui ne doivent jamais dépendre du chemin objet :
 *  - un document d'un autre projet est introuvable (404, pas 403) ;
 *  - un chemin falsifié est refusé avant tout accès au stockage ;
 *  - un fichier dont la signature n'est pas un PDF est refusé ;
 *  - aucune ligne n'est créée si le stockage échoue ;
 *  - aucun objet n'est laissé si la base échoue.
 */

describe('UploadService — stockage objet et isolation', () => {
  let service: UploadService;
  let prisma: any;
  let orgAccess: any;
  let storage: any;
  let tmpDir: string;

  const plan = {
    hypothesis: {
      axis: {
        objective: {
          project: {
            id: 'project-A',
            organisation_id: 'org-A',
            owner_user_id: 'user-A',
            organisation: { members: [{ user_id: 'user-A', statut: 'ACTIF' }] },
          },
        },
      },
    },
  };

  const pdfFile = (filename = 'doc.pdf', content = '%PDF-1.7 contenu') => {
    const filePath = path.join(tmpDir, `${Math.random().toString(36).slice(2)}.pdf`);
    fs.writeFileSync(filePath, content);
    return {
      path: filePath,
      originalname: filename,
      size: Buffer.byteLength(content),
      mimetype: 'application/pdf',
    };
  };

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'veille-upload-'));

    prisma = {
      collectionPlan: { findUnique: jest.fn().mockResolvedValue(plan) },
      rawItem: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
        findFirst: jest.fn(),
      },
      processedItem: { delete: jest.fn() },
      enrichedItem: { deleteMany: jest.fn() },
    };
    orgAccess = { assertProjectRead: jest.fn().mockResolvedValue(undefined) };
    storage = {
      provider: 'minio',
      bucket: 'veilleai-documents',
      maxObjectBytes: 50 * 1024 * 1024,
      upload: jest.fn(),
      delete: jest.fn().mockResolvedValue(undefined),
      download: jest.fn(),
      getPresignedUrl: jest.fn(),
      reference: (key: string) => `minio://veilleai-documents/${key}`,
    };

    service = new UploadService(
      prisma,
      orgAccess,
      storage,
      fakeDocumentExtractor(),
    );
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('refuse un fichier dont la signature n’est pas un PDF', async () => {
    const file = pdfFile('faux.pdf', '<html>pas un pdf</html>');

    await expect(
      service.uploadPdf(file, 'plan-1', 'user-A'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.upload).not.toHaveBeenCalled();
    expect(prisma.rawItem.create).not.toHaveBeenCalled();
    // Le fichier temporaire de Multer est supprimé.
    expect(fs.existsSync(file.path)).toBe(false);
  });

  it('stocke le PDF puis crée la référence en base', async () => {
    const file = pdfFile();
    storage.upload.mockResolvedValue({
      provider: 'minio',
      bucket: 'veilleai-documents',
      key: 'organizations/org-A/projects/project-A/documents/doc/doc.pdf',
      size: 16,
      contentType: 'application/pdf',
      sha256: 'a'.repeat(64),
    });
    prisma.rawItem.create.mockResolvedValue({ id: 'raw-1' });

    const result = await service.uploadPdf(file, 'plan-1', 'user-A');

    expect(storage.upload).toHaveBeenCalledTimes(1);
    expect(result.file_path).toMatch(/^minio:\/\/veilleai-documents\//);
    expect(result.duplicate).toBe(false);

    const created = prisma.rawItem.create.mock.calls[0][0].data;
    expect(created.file_path).toBe(result.file_path);
    expect(created.metadata.storage.provider).toBe('minio');
    expect(created.metadata.storage.sha256).toHaveLength(64);
  });

  it('ne crée aucune ligne si le stockage échoue', async () => {
    const file = pdfFile();
    storage.upload.mockRejectedValue(new Error('MinIO indisponible'));

    await expect(service.uploadPdf(file, 'plan-1', 'user-A')).rejects.toThrow(
      'MinIO indisponible',
    );
    expect(prisma.rawItem.create).not.toHaveBeenCalled();
    expect(fs.existsSync(file.path)).toBe(false);
  });

  it('supprime l’objet si la création en base échoue', async () => {
    const file = pdfFile();
    storage.upload.mockResolvedValue({
      provider: 'minio',
      bucket: 'veilleai-documents',
      key: 'organizations/org-A/projects/project-A/documents/doc/doc.pdf',
      size: 16,
      contentType: 'application/pdf',
      sha256: 'b'.repeat(64),
    });
    prisma.rawItem.create.mockRejectedValue(new Error('panne base'));

    await expect(service.uploadPdf(file, 'plan-1', 'user-A')).rejects.toThrow(
      'panne base',
    );
    expect(storage.delete).toHaveBeenCalledWith(
      'organizations/org-A/projects/project-A/documents/doc/doc.pdf',
    );
  });

  it('renvoie 404 pour le document d’un autre projet', async () => {
    prisma.rawItem.findUnique.mockResolvedValue({
      project_id: 'project-B',
      file_path: 'minio://veilleai-documents/organizations/org-B/x.pdf',
    });
    orgAccess.assertProjectRead.mockRejectedValue(new Error('interdit'));

    const res = new PassThrough();
    await expect(
      service.serveDocument('raw-B', 'user-A', res as any),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.download).not.toHaveBeenCalled();
  });

  it('refuse un chemin objet falsifié sans toucher au stockage', async () => {
    prisma.rawItem.findUnique.mockResolvedValue({
      project_id: 'project-A',
      file_path: 'minio://veilleai-documents/organizations/../../etc/passwd',
    });

    const res = new PassThrough();
    await expect(
      service.serveDocument('raw-1', 'user-A', res as any),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.download).not.toHaveBeenCalled();
  });

  it('sert le document autorisé depuis le stockage objet', async () => {
    prisma.rawItem.findUnique.mockResolvedValue({
      project_id: 'project-A',
      file_path: 'minio://veilleai-documents/organizations/org-A/doc.pdf',
    });
    storage.download.mockResolvedValue({
      stream: Readable.from(Buffer.from('%PDF-1.7')),
      size: 8,
      contentType: 'application/pdf',
    });

    const res: any = new PassThrough();
    res.setHeader = jest.fn();
    await service.serveDocument('raw-1', 'user-A', res);

    expect(orgAccess.assertProjectRead).toHaveBeenCalledWith('project-A', 'user-A');
    expect(storage.download).toHaveBeenCalledWith(
      'organizations/org-A/doc.pdf',
    );
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Type',
      'application/pdf',
    );
    expect(res.setHeader).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
  });

  it('génère une URL présignée après contrôle des droits', async () => {
    prisma.rawItem.findUnique.mockResolvedValue({
      project_id: 'project-A',
      file_path: 'minio://veilleai-documents/organizations/org-A/doc.pdf',
    });
    storage.getPresignedUrl.mockResolvedValue('http://minio/presigned');

    const result = await service.getDocumentUrl('raw-1', 'user-A');
    expect(result).toMatchObject({
      url: 'http://minio/presigned',
      provider: 'minio',
    });
    expect(result.expires_in).toBeGreaterThan(0);
  });

  it('renvoie la route authentifiée pour un document local', async () => {
    prisma.rawItem.findUnique.mockResolvedValue({
      project_id: 'project-A',
      file_path: 'uploads/pdfs/ancien.pdf',
    });

    const result = await service.getDocumentUrl('raw-1', 'user-A');
    expect(result).toMatchObject({
      url: null,
      path: '/uploads/pdfs/ancien.pdf',
      provider: 'local',
    });
    expect(storage.getPresignedUrl).not.toHaveBeenCalled();
  });

  it('refuse une URL présignée pour un document d’un autre projet', async () => {
    prisma.rawItem.findUnique.mockResolvedValue({
      project_id: 'project-B',
      file_path: 'minio://veilleai-documents/organizations/org-B/doc.pdf',
    });
    orgAccess.assertProjectRead.mockRejectedValue(new Error('interdit'));

    await expect(service.getDocumentUrl('raw-B', 'user-A')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(storage.getPresignedUrl).not.toHaveBeenCalled();
  });
});
