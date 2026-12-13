/**
 * Processus fils d'extraction PDF.
 *
 * Isolé du serveur pour deux raisons :
 *  - un PDF malformé peut faire exploser la mémoire ou boucler ;
 *  - le délai maximal doit pouvoir être appliqué en tuant le processus.
 *
 * Entrée : argument 1 = JSON `{ filePath, maxPages }`.
 * Sortie : un message IPC unique, puis arrêt immédiat.
 */
import * as fs from 'fs';
import { PDFParse } from 'pdf-parse';

interface ChildInput {
  filePath: string;
  maxPages: number;
}

export type ChildErrorCode =
  | 'password_protected'
  | 'corrupt'
  | 'empty_file'
  | 'extraction_failed';

/**
 * Message unique renvoyé au parent. Un seul type, avec des champs optionnels :
 * `strictNullChecks` est désactivé dans ce projet, donc une union
 * discriminée par un booléen ne se réduit pas correctement.
 */
export interface ChildResult {
  ok: boolean;
  code?: ChildErrorCode;
  /** Message borné, sans contenu du document. */
  message?: string;
  total?: number;
  pages?: Array<{ num: number; text: string }>;
  durationMs?: number;
}

/** Classe une erreur pdf.js en code stable, compréhensible par le parent. */
export function classifyPdfError(error: unknown): ChildErrorCode {
  const name = (error as { name?: string })?.name || '';
  const message = String((error as { message?: string })?.message || '');
  if (name === 'PasswordException' || /password/i.test(message)) {
    return 'password_protected';
  }
  if (/size is zero bytes|pdf file is empty/i.test(message)) {
    return 'empty_file';
  }
  if (
    name === 'InvalidPDFException' ||
    name === 'FormatError' ||
    /invalid pdf structure/i.test(message)
  ) {
    return 'corrupt';
  }
  return 'extraction_failed';
}

async function extract(input: ChildInput): Promise<ChildResult> {
  const startedAt = Date.now();
  if (!input?.filePath) {
    return { ok: false, code: 'extraction_failed', message: 'Chemin absent' };
  }

  let stats: fs.Stats;
  try {
    stats = fs.statSync(input.filePath);
  } catch {
    return { ok: false, code: 'extraction_failed', message: 'Fichier absent' };
  }
  if (!stats.isFile() || stats.size === 0) {
    return { ok: false, code: 'empty_file', message: 'Fichier vide' };
  }

  const data = fs.readFileSync(input.filePath);
  const parser = new PDFParse({ data, verbosity: 0 });
  try {
    // `first` limite le nombre de pages réellement analysées ; `total` reste
    // le nombre de pages du document, pour décider de la limite.
    const parsed = await parser.getText({
      first: Math.max(1, input.maxPages),
    });
    return {
      ok: true,
      total: parsed.total,
      pages: parsed.pages.map((page) => ({ num: page.num, text: page.text ?? '' })),
      durationMs: Date.now() - startedAt,
    };
  } catch (error) {
    const code = classifyPdfError(error);
    return {
      ok: false,
      code,
      message: String((error as { message?: string })?.message || 'Erreur PDF').slice(
        0,
        200,
      ),
    };
  } finally {
    await parser.destroy().catch(() => undefined);
  }
}

function send(result: ChildResult) {
  if (process.send) {
    process.send(result, () => process.exit(0));
  } else {
    process.exit(0);
  }
}

if (require.main === module) {
  void (async () => {
    let input: ChildInput;
    try {
      input = JSON.parse(process.argv[2] || '{}');
    } catch {
      send({ ok: false, code: 'extraction_failed', message: 'Entrée invalide' });
      return;
    }
    try {
      send(await extract(input));
    } catch (error) {
      send({
        ok: false,
        code: 'extraction_failed',
        message: String(error?.message || 'Erreur').slice(0, 200),
      });
    }
  })();
}
