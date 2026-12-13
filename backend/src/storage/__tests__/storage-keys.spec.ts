import {
  buildDocumentKey,
  matchesSignature,
  parseStorageReference,
  storageReference,
  StorageError,
} from '../storage.types';

/**
 * Clés objet, références et signatures : fonctions pures, sans réseau.
 * Ce sont les seules barrières entre un nom de fichier fourni par un
 * utilisateur et une clé de stockage.
 */

describe('buildDocumentKey', () => {
  it('construit l’arborescence organisation / projet / document', () => {
    const key = buildDocumentKey({
      organisationId: 'org-1',
      projectId: 'proj-1',
      documentId: 'doc-1',
      filename: 'Rapport annuel 2025.PDF',
    });

    expect(key).toBe(
      'organizations/org-1/projects/proj-1/documents/doc-1/Rapport-annuel-2025.pdf',
    );
  });

  it('remplace une organisation absente par un segment stable', () => {
    const key = buildDocumentKey({
      organisationId: null,
      projectId: 'proj-1',
      documentId: 'doc-1',
      filename: 'a.pdf',
    });
    expect(key).toContain('organizations/_none/');
  });

  it('neutralise une tentative de traversée de répertoire', () => {
    const key = buildDocumentKey({
      organisationId: '../../etc',
      projectId: '..',
      documentId: '../..',
      filename: '../../etc/passwd.pdf',
    });

    expect(key).not.toContain('..');
    expect(key.startsWith('organizations/')).toBe(true);
    expect(() => parseStorageReference(`minio://bucket/${key}`)).not.toThrow();
  });

  it('retire les caractères interdits et borne la longueur', () => {
    const key = buildDocumentKey({
      organisationId: 'org 1§',
      projectId: 'proj/1',
      documentId: 'doc\t1',
      filename: `${'a'.repeat(200)}.pdf`,
    });

    expect(key).toMatch(/^[A-Za-z0-9._/-]+$/);
    expect(key.length).toBeLessThanOrEqual(512);
  });
});

describe('parseStorageReference', () => {
  it('reconnaît une référence MinIO', () => {
    const parsed = parseStorageReference(
      'minio://veilleai-documents/organizations/org/projects/p/documents/d/original.pdf',
    );
    expect(parsed).toEqual({
      provider: 'minio',
      bucket: 'veilleai-documents',
      key: 'organizations/org/projects/p/documents/d/original.pdf',
    });
  });

  it('reconnaît un chemin local historique', () => {
    expect(parseStorageReference('uploads/pdfs/abc.pdf')).toEqual({
      provider: 'local',
      key: 'uploads/pdfs/abc.pdf',
    });
  });

  it('refuse une référence vide ou falsifiée', () => {
    expect(() => parseStorageReference('')).toThrow(StorageError);
    expect(() => parseStorageReference('minio://bucket')).toThrow(StorageError);
    expect(() =>
      parseStorageReference('minio://bucket/../secret.pdf'),
    ).toThrow(StorageError);
    expect(() =>
      parseStorageReference('minio://bucket/organizations/../../etc/passwd'),
    ).toThrow(StorageError);
    expect(() =>
      parseStorageReference('minio://bucket/chemin\\windows\\x.pdf'),
    ).toThrow(StorageError);
    expect(() =>
      parseStorageReference('minio://bucket/chemin/\0x.pdf'),
    ).toThrow(StorageError);
  });
});

describe('storageReference', () => {
  it('préfixe uniquement le fournisseur objet', () => {
    expect(storageReference('minio', 'b', 'k/x.pdf')).toBe('minio://b/k/x.pdf');
    expect(storageReference('local', '', 'uploads/pdfs/x.pdf')).toBe(
      'uploads/pdfs/x.pdf',
    );
  });
});

describe('matchesSignature', () => {
  it('accepte un PDF et refuse un HTML déguisé', () => {
    expect(matchesSignature('.pdf', Buffer.from('%PDF-1.7'))).toBe(true);
    expect(matchesSignature('.pdf', Buffer.from('<html>'))).toBe(false);
  });

  it('accepte un ZIP (docx/xlsx) et un PNG', () => {
    expect(matchesSignature('.docx', Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(
      true,
    );
    expect(matchesSignature('.xlsx', Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(
      true,
    );
    expect(
      matchesSignature('.png', Buffer.from([0x89, 0x50, 0x4e, 0x47])),
    ).toBe(true);
  });

  it('ne bloque pas un format sans signature connue', () => {
    expect(matchesSignature('.txt', Buffer.from('hello'))).toBe(true);
  });
});
