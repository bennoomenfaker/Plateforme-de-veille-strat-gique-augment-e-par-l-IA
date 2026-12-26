/**
 * Lecture bornée des entrées d'une archive ZIP (OOXML : XLSX, PPTX).
 *
 * Complète `readZipEntry` (lecture d'une seule entrée) avec un listing du
 * répertoire central et une lecture par motif, toujours avec les mêmes
 * bornes strictes : taille décompressée plafonnée par entrée et au total,
 * aucun chemin arbitraire écrit sur le disque (les noms d'entrées ne sont
 * jamais utilisés comme chemins de fichiers).
 */
import { OoxmlError } from './ooxml-text';

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const MAX_ARCHIVE_SCAN = 66_000;

export interface ZipEntryInfo {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
}

/** Liste les entrées du répertoire central. Liste vide si archive illisible. */
export function listZipEntries(archive: Buffer): ZipEntryInfo[] {
  if (!Buffer.isBuffer(archive) || archive.length < 22) return [];

  const scanStart = Math.max(0, archive.length - MAX_ARCHIVE_SCAN);
  let eocd = -1;
  for (let index = archive.length - 22; index >= scanStart; index--) {
    if (archive.readUInt32LE(index) === EOCD_SIGNATURE) {
      eocd = index;
      break;
    }
  }
  if (eocd < 0) return [];

  const entries = archive.readUInt16LE(eocd + 10);
  const centralOffset = archive.readUInt32LE(eocd + 16);
  if (centralOffset >= archive.length) return [];

  const result: ZipEntryInfo[] = [];
  let cursor = centralOffset;
  for (let index = 0; index < entries; index++) {
    if (cursor + 46 > archive.length) return result;
    if (archive.readUInt32LE(cursor) !== CENTRAL_SIGNATURE) return result;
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
    result.push({ name, method, compressedSize, uncompressedSize, localOffset });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return result;
}

function inflateEntry(
  archive: Buffer,
  entry: ZipEntryInfo,
  maxInflatedBytes: number,
): Buffer {
  if (entry.uncompressedSize > maxInflatedBytes) {
    throw new OoxmlError('too_large', 'Entrée d’archive trop volumineuse');
  }
  const localOffset = entry.localOffset;
  if (localOffset + 30 > archive.length) {
    throw new OoxmlError('corrupt', 'En-tête local invalide');
  }
  if (archive.readUInt32LE(localOffset) !== LOCAL_SIGNATURE) {
    throw new OoxmlError('corrupt', 'En-tête local invalide');
  }
  const localNameLength = archive.readUInt16LE(localOffset + 26);
  const localExtraLength = archive.readUInt16LE(localOffset + 28);
  const dataStart = localOffset + 30 + localNameLength + localExtraLength;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > archive.length || dataStart > dataEnd) {
    throw new OoxmlError('corrupt', 'Données compressées invalides');
  }
  const data = archive.subarray(dataStart, dataEnd);
  if (entry.method === 0) {
    if (data.length > maxInflatedBytes) {
      throw new OoxmlError('too_large', 'Entrée d’archive trop volumineuse');
    }
    return Buffer.from(data);
  }
  if (entry.method !== 8) {
    throw new OoxmlError('unsupported', 'Méthode de compression inconnue');
  }
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const zlib = require('zlib') as typeof import('zlib');
  try {
    return zlib.inflateRawSync(data, { maxOutputLength: maxInflatedBytes });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/maxOutputLength|buffer/i.test(message)) {
      throw new OoxmlError('too_large', 'Entrée d’archive trop volumineuse');
    }
    throw new OoxmlError('corrupt', 'Archive illisible');
  }
}

/**
 * Lit les entrées dont le nom correspond au motif, dans l'ordre fourni par
 * `names` si précisé, sinon dans l'ordre du répertoire central.
 *
 * Le total décompressé est plafonné (`maxTotalBytes`) : au-delà, l'extraction
 * est abandonnée avec `too_large` (protection anti-bombe ZIP).
 */
export function readZipEntriesMatching(
  archive: Buffer,
  matcher: (name: string) => boolean,
  options: { maxEntryBytes?: number; maxTotalBytes?: number; names?: string[] } = {},
): Array<{ name: string; content: Buffer }> {
  const maxEntryBytes = options.maxEntryBytes ?? 20 * 1024 * 1024;
  const maxTotalBytes = options.maxTotalBytes ?? 50 * 1024 * 1024;
  let entries = listZipEntries(archive).filter((entry) => matcher(entry.name));
  if (options.names) {
    const byName = new Map(entries.map((entry) => [entry.name, entry]));
    const ordered: ZipEntryInfo[] = [];
    for (const name of options.names) {
      const entry = byName.get(name);
      if (entry) ordered.push(entry);
    }
    entries = ordered;
  }

  const result: Array<{ name: string; content: Buffer }> = [];
  let total = 0;
  for (const entry of entries) {
    const content = inflateEntry(archive, entry, maxEntryBytes);
    total += content.length;
    if (total > maxTotalBytes) {
      throw new OoxmlError('too_large', 'Archive décompressée trop volumineuse');
    }
    result.push({ name: entry.name, content });
  }
  return result;
}

/** Lit une entrée précise (alias borné de `readZipEntry`). */
export function readNamedZipEntry(
  archive: Buffer,
  entryName: string,
  maxInflatedBytes = 20 * 1024 * 1024,
): Buffer | null {
  const entries = readZipEntriesMatching(archive, (name) => name === entryName, {
    maxEntryBytes: maxInflatedBytes,
    maxTotalBytes: maxInflatedBytes,
  });
  return entries.length > 0 ? entries[0].content : null;
}
