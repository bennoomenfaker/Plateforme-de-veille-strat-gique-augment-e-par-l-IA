import { Readable } from 'stream';

/**
 * Contrat de stockage indépendant du fournisseur.
 *
 * Les services métier (upload, collecte, rapports) ne parlent jamais au SDK
 * MinIO : ils passent par `StorageService`. Remplacer MinIO par un autre
 * stockage compatible S3 ne demande que de changer l'implémentation.
 */

export type StorageProviderName = 'local' | 'minio';

export type StorageErrorCode =
  | 'UNAVAILABLE'
  | 'NOT_FOUND'
  | 'INVALID_INPUT'
  | 'TOO_LARGE'
  | 'UPLOAD_FAILED'
  | 'DELETE_FAILED'
  | 'PRESIGN_FAILED'
  | 'BUCKET_MISSING';

export class StorageError extends Error {
  constructor(
    readonly code: StorageErrorCode,
    message: string,
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'StorageError';
  }
}

export interface StorageSettings {
  provider: StorageProviderName;
  endpoint: string;
  port: number;
  useSsl: boolean;
  accessKey: string;
  secretKey: string;
  bucket: string;
  region: string;
  /** Durée de validité maximale d'une URL présignée, en secondes. */
  presignTtlSeconds: number;
  /** Racine du stockage local (fournisseur `local` uniquement). */
  localRoot: string;
  /** Taille maximale acceptée par le fournisseur. */
  maxObjectBytes: number;
}

export interface StorageUploadInput {
  key: string;
  body: Buffer | Readable;
  size?: number;
  contentType: string;
  sha256?: string;
  metadata?: Record<string, string>;
}

export interface StoredObject {
  provider: StorageProviderName;
  bucket: string;
  key: string;
  size: number;
  contentType: string;
  etag?: string;
  sha256?: string;
  storedAt: Date;
  metadata?: Record<string, string>;
}

export interface StorageReadResult {
  stream: Readable;
  size: number;
  contentType: string;
  etag?: string;
}

/** Métadonnées minimales nécessaires à l’audit, sans ouverture ni mutation. */
export interface ListedStorageObject {
  key: string;
  size: number;
  etag?: string;
  storedAt?: Date;
}

export interface StorageHealth {
  ok: boolean;
  provider: StorageProviderName;
  bucket?: string;
  detail?: string;
}

/** Référence enregistrée en base : `minio://bucket/cle` ou chemin local. */
export interface ParsedReference {
  provider: StorageProviderName;
  bucket?: string;
  key: string;
}

const MINIO_PREFIX = 'minio://';

/** Caractères autorisés dans un segment de clé. */
const SAFE_SEGMENT = /^[A-Za-z0-9._-]+$/;

/**
 * Refuse toute clé dangereuse : segment vide, `..`, séparateurs Windows,
 * caractère de contrôle, longueur excessive.
 */
export function assertSafeObjectKey(key: string): string {
  if (!key || typeof key !== 'string') {
    throw new StorageError('INVALID_INPUT', 'Clé objet vide');
  }
  if (key.length > 512) {
    throw new StorageError('INVALID_INPUT', 'Clé objet trop longue');
  }
  if (/[\0\r\n]/.test(key)) {
    throw new StorageError('INVALID_INPUT', 'Clé objet invalide');
  }
  if (key.includes('\\')) {
    throw new StorageError('INVALID_INPUT', 'Séparateur interdit dans la clé');
  }
  const segments = key.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new StorageError('INVALID_INPUT', 'Chemin objet falsifié');
  }
  if (segments.some((segment) => !SAFE_SEGMENT.test(segment))) {
    throw new StorageError('INVALID_INPUT', 'Caractères interdits dans la clé');
  }
  return key;
}

/**
 * Construit la clé d'un document original.
 *
 * `organizations/{org}/projects/{project}/documents/{document}/original.pdf`
 * Le chemin n'est **jamais** une autorisation : les droits sont vérifiés côté
 * NestJS avant chaque lecture.
 */
export function buildDocumentKey(input: {
  organisationId?: string | null;
  projectId: string;
  documentId: string;
  filename: string;
  variant?: string;
}): string {
  const segment = (value: string, fallback: string) => {
    const cleaned = String(value || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9._-]/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^[.-]+/, '')
      .slice(0, 80);
    return cleaned || fallback;
  };

  const organisation = segment(input.organisationId ?? '', '_none');
  const project = segment(input.projectId, '_none');
  const document = segment(input.documentId, '_none');

  const rawName = String(input.filename || 'document.bin');
  const dot = rawName.lastIndexOf('.');
  const extension =
    dot > 0 ? rawName.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, '') : '';
  const base = segment(dot > 0 ? rawName.slice(0, dot) : rawName, 'document');
  const name = extension ? `${base}.${extension}` : base;

  const variant = input.variant ? `${segment(input.variant, 'original')}-` : '';
  return assertSafeObjectKey(
    `organizations/${organisation}/projects/${project}/documents/${document}/${variant}${name}`,
  );
}

/** Analyse une référence stockée en base. */
export function parseStorageReference(reference: string): ParsedReference {
  if (!reference) {
    throw new StorageError('INVALID_INPUT', 'Référence de stockage vide');
  }
  if (reference.startsWith(MINIO_PREFIX)) {
    const rest = reference.slice(MINIO_PREFIX.length);
    const slash = rest.indexOf('/');
    if (slash <= 0) {
      throw new StorageError('INVALID_INPUT', 'Référence MinIO invalide');
    }
    const bucket = rest.slice(0, slash);
    const key = assertSafeObjectKey(rest.slice(slash + 1));
    return { provider: 'minio', bucket, key };
  }
  return { provider: 'local', key: reference };
}

/** Construit la référence enregistrée en base. */
export function storageReference(
  provider: StorageProviderName,
  bucket: string,
  key: string,
): string {
  return provider === 'minio' ? `${MINIO_PREFIX}${bucket}/${key}` : key;
}

/** Types MIME servis explicitement : aucune détection implicite. */
export const SERVED_MIME_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
};

/** Signature binaire attendue pour les formats vérifiables. */
export const FILE_SIGNATURES: Record<string, Buffer> = {
  '.pdf': Buffer.from('%PDF-'),
  '.docx': Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  '.xlsx': Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  '.pptx': Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  '.png': Buffer.from([0x89, 0x50, 0x4e, 0x47]),
  '.jpg': Buffer.from([0xff, 0xd8, 0xff]),
  '.jpeg': Buffer.from([0xff, 0xd8, 0xff]),
  '.gif': Buffer.from('GIF8'),
};

/**
 * Vérifie la signature binaire d'un fichier.
 * @returns `true` si le format n'a pas de signature connue, `false` sinon si
 * la signature ne correspond pas.
 */
export function matchesSignature(
  extension: string,
  head: Buffer,
): boolean {
  const expected = FILE_SIGNATURES[extension.toLowerCase()];
  if (!expected) return true;
  if (head.length < expected.length) return false;
  return head.subarray(0, expected.length).equals(expected);
}
