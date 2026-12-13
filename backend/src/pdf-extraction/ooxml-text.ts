/**
 * Lecture du texte d'un fichier DOCX (Word) et d'un fichier texte brut.
 *
 * Aucune dépendance ajoutée : un DOCX est une archive ZIP qui contient
 * `word/document.xml`. On lit **une seule entrée** de l'archive, avec des
 * bornes strictes (taille décompressée plafonnée) pour éviter une bombe ZIP.
 *
 * Ce module ne fait que produire du texte ; la normalisation, les offsets et
 * les statuts sont gérés par l'extracteur commun.
 */

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const MAX_ARCHIVE_SCAN = 66_000;
const DEFAULT_MAX_INFLATED = 50 * 1024 * 1024;

export class OoxmlError extends Error {
  constructor(
    readonly code: 'corrupt' | 'too_large' | 'unsupported',
    message: string,
  ) {
    super(message);
    this.name = 'OoxmlError';
  }
}

/**
 * Extrait une entrée d'une archive ZIP.
 * @returns le contenu décompressé, ou `null` si l'entrée est absente.
 */
export function readZipEntry(
  archive: Buffer,
  entryName: string,
  maxInflatedBytes = DEFAULT_MAX_INFLATED,
): Buffer | null {
  if (!Buffer.isBuffer(archive) || archive.length < 22) return null;

  const scanStart = Math.max(0, archive.length - MAX_ARCHIVE_SCAN);
  let eocd = -1;
  for (let index = archive.length - 22; index >= scanStart; index--) {
    if (archive.readUInt32LE(index) === EOCD_SIGNATURE) {
      eocd = index;
      break;
    }
  }
  if (eocd < 0) return null;

  const entries = archive.readUInt16LE(eocd + 10);
  const centralOffset = archive.readUInt32LE(eocd + 16);
  if (centralOffset >= archive.length) return null;

  let cursor = centralOffset;
  for (let index = 0; index < entries; index++) {
    if (cursor + 46 > archive.length) return null;
    if (archive.readUInt32LE(cursor) !== CENTRAL_SIGNATURE) return null;

    const method = archive.readUInt16LE(cursor + 10);
    const compressedSize = archive.readUInt32LE(cursor + 20);
    const uncompressedSize = archive.readUInt32LE(cursor + 24);
    const nameLength = archive.readUInt16LE(cursor + 28);
    const extraLength = archive.readUInt16LE(cursor + 30);
    const commentLength = archive.readUInt16LE(cursor + 32);
    const localOffset = archive.readUInt32LE(cursor + 42);
    const name = archive
      .subarray(cursor + 46, cursor + 46 + nameLength)
      .toString('utf8');

    if (name === entryName) {
      if (uncompressedSize > maxInflatedBytes) {
        throw new OoxmlError('too_large', 'Entrée DOCX trop volumineuse');
      }
      if (localOffset + 30 > archive.length) {
        throw new OoxmlError('corrupt', 'En-tête local invalide');
      }
      if (archive.readUInt32LE(localOffset) !== LOCAL_SIGNATURE) {
        throw new OoxmlError('corrupt', 'En-tête local invalide');
      }
      const localNameLength = archive.readUInt16LE(localOffset + 26);
      const localExtraLength = archive.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const dataEnd = dataStart + compressedSize;
      if (dataEnd > archive.length || dataStart > dataEnd) {
        throw new OoxmlError('corrupt', 'Données compressées invalides');
      }
      const data = archive.subarray(dataStart, dataEnd);

      if (method === 0) {
        if (data.length > maxInflatedBytes) {
          throw new OoxmlError('too_large', 'Entrée DOCX trop volumineuse');
        }
        return Buffer.from(data);
      }
      if (method !== 8) {
        throw new OoxmlError('unsupported', 'Méthode de compression inconnue');
      }
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const zlib = require('zlib') as typeof import('zlib');
      try {
        return zlib.inflateRawSync(data, { maxOutputLength: maxInflatedBytes });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/maxOutputLength|buffer/i.test(message)) {
          throw new OoxmlError('too_large', 'Entrée DOCX trop volumineuse');
        }
        throw new OoxmlError('corrupt', 'Archive DOCX illisible');
      }
    }

    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return null;
}

/** Décode les entités XML courantes (`&amp;`, `&#233;`, …). */
export function decodeXmlEntities(value: string): string {
  return value.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    switch (entity) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      case 'nbsp':
        return ' ';
      default:
        return match;
    }
  });
}

/**
 * Convertit `word/document.xml` en texte.
 *
 * - un paragraphe Word devient un bloc séparé par une ligne vide ;
 * - un saut de ligne interne devient `\n` ;
 * - le contenu supprimé (`w:del`) et les instructions de champ sont ignorés.
 */
export function docxXmlToText(xml: string): string {
  if (!xml) return '';
  const withoutDeleted = xml
    .replace(/<w:delText[\s\S]*?<\/w:delText>/g, '')
    .replace(/<w:instrText[\s\S]*?<\/w:instrText>/g, '');

  const text = withoutDeleted
    .replace(/<w:tab[^>]*\/>/g, '\t')
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<w:cr[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n\n')
    .replace(/<\/w:tr>/g, '\n')
    .replace(/<\/w:tc>/g, '\t')
    .replace(/<[^>]+>/g, '');

  return decodeXmlEntities(text).replace(/\u0000/g, '');
}

/** Extrait le texte d'un DOCX complet. */
export function extractDocxText(
  archive: Buffer,
  maxInflatedBytes = DEFAULT_MAX_INFLATED,
): string {
  const entry = readZipEntry(archive, 'word/document.xml', maxInflatedBytes);
  if (!entry) {
    throw new OoxmlError('corrupt', 'Document Word illisible (document.xml absent)');
  }
  return docxXmlToText(entry.toString('utf8'));
}

/** Détecte un fichier DOCX (archive ZIP contenant Word). */
export function isDocxSignature(head: Buffer): boolean {
  return head.length >= 4 && head.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
}

/** Décode un fichier texte : UTF-8 par défaut, BOM retiré. */
export function decodeTextFile(buffer: Buffer): string {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.subarray(3).toString('utf8');
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString('utf16le');
  }
  return buffer.toString('utf8');
}
