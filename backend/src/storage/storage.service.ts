import { Readable } from 'stream';
import {
  StorageHealth,
  StorageProviderName,
  StorageReadResult,
  StorageUploadInput,
  StoredObject,
  ListedStorageObject,
  storageReference,
} from './storage.types';

/**
 * Contrat commun de stockage.
 *
 * Injecté partout par le jeton `StorageService` : `UploadService`,
 * `PdfScraperService`, rapports et, plus tard, l'extracteur PDF. Aucun service
 * métier n'importe le SDK MinIO.
 *
 * `bucket` est vide pour le fournisseur `local`.
 */
export abstract class StorageService {
  abstract readonly provider: StorageProviderName;
  abstract readonly bucket: string;
  abstract readonly maxObjectBytes: number;

  abstract upload(input: StorageUploadInput): Promise<StoredObject>;
  abstract download(key: string): Promise<StorageReadResult>;
  abstract delete(key: string): Promise<void>;
  abstract exists(key: string): Promise<boolean>;
  abstract getMetadata(key: string): Promise<StoredObject | null>;
  /** Liste en lecture seule les objets stockés, éventuellement sous préfixe. */
  abstract listObjects(prefix?: string): Promise<ListedStorageObject[]>;

  /**
   * URL temporaire d'accès direct.
   * `null` quand le fournisseur n'en produit pas (stockage local) : l'appelant
   * sert alors le fichier par la route authentifiée.
   */
  abstract getPresignedUrl(
    key: string,
    expiresInSeconds?: number,
  ): Promise<string | null>;

  abstract healthCheck(): Promise<StorageHealth>;

  /** Vérifie l'existence du conteneur (bucket) ; sans effet en local. */
  async ensureReady(): Promise<void> {
    return;
  }

  /** Référence à stocker en base (`minio://bucket/cle` ou chemin local). */
  reference(key: string): string {
    return storageReference(this.provider, this.bucket, key);
  }

  protected toStream(body: Buffer | Readable): Readable {
    if (Buffer.isBuffer(body)) {
      return Readable.from(body);
    }
    return body;
  }
}
