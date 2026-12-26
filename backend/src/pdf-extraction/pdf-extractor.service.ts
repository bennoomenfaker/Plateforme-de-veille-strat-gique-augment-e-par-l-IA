import { Injectable, Logger } from '@nestjs/common';
import { fork } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { StorageService } from '../storage/storage.service';
import { StorageError, parseStorageReference } from '../storage/storage.types';
import {
  DEFAULT_PDF_LIMITS,
  PDF_EXTRACTOR_NAME,
  PDF_EXTRACTOR_VERSION,
  PdfExtractionLimits,
  PdfExtractionReason,
  PdfExtractionResult,
  PdfExtractionStatus,
} from './pdf-extraction.types';
import { buildPdfText } from './pdf-text';
import { OcrService } from './ocr.service';

/** Signature binaire d'un PDF. */
const PDF_MAGIC = Buffer.from('%PDF-');
const CHILD_ENTRY = 'pdf-extract.child.js';

interface ChildPayload {
  ok: boolean;
  code?: string;
  message?: string;
  total?: number;
  pages?: Array<{ num: number; text: string }>;
  durationMs?: number;
}

/**
 * Extraction du texte d'un PDF, depuis une référence de stockage.
 *
 * - Le PDF est lu **via `StorageService`** : aucune lecture directe d'un
 *   chemin MinIO, et l'extracteur ne connaît pas le SDK S3.
 * - L'analyse tourne dans un **processus fils** : mémoire bornée, délai
 *   maximal, aucun processus bloqué après un échec.
 * - Les pages sans couche texte (scans) sont reconnues par OCR réel
 *   (`OcrService`, tesseract + pdftoppm) quand il est disponible ; sinon le
 *   comportement historique est conservé (`ocrRequired: true`).
 * - Le fichier temporaire est toujours supprimé, même en cas d'erreur.
 * - Deux extractions au plus en parallèle (configurable).
 */
@Injectable()
export class PdfExtractorService {
  private readonly logger = new Logger(PdfExtractorService.name);

  private active = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(
    private readonly storage: StorageService,
    private readonly ocr?: OcrService,
  ) {}

  /** Limites effectives, lues dans l'environnement au moment de l'appel. */
  get limits(): PdfExtractionLimits {
    return {
      maxBytes: readInt('PDF_EXTRACT_MAX_BYTES', DEFAULT_PDF_LIMITS.maxBytes),
      maxPages: readInt('PDF_EXTRACT_MAX_PAGES', DEFAULT_PDF_LIMITS.maxPages),
      maxCharsPerPage: readInt(
        'PDF_EXTRACT_MAX_CHARS_PER_PAGE',
        DEFAULT_PDF_LIMITS.maxCharsPerPage,
      ),
      maxChars: readInt('PDF_EXTRACT_MAX_CHARS', DEFAULT_PDF_LIMITS.maxChars),
      timeoutMs: readInt('PDF_EXTRACT_TIMEOUT_MS', DEFAULT_PDF_LIMITS.timeoutMs),
      memoryMb: readInt('PDF_EXTRACT_MEMORY_MB', DEFAULT_PDF_LIMITS.memoryMb),
      concurrency: Math.max(
        1,
        readInt('PDF_EXTRACT_CONCURRENCY', DEFAULT_PDF_LIMITS.concurrency),
      ),
    };
  }

  /**
   * Extrait le texte d'un PDF désigné par sa référence de stockage
   * (`minio://bucket/clé` ou chemin local historique).
   */
  async extract(reference: string): Promise<PdfExtractionResult> {
    const limits = this.limits;
    const startedAt = Date.now();

    const read = await this.readBuffer(reference, limits.maxBytes);
    if (!read.ok || !read.buffer) {
      return this.failure(
        read.reason ?? 'file_missing',
        read.sha256,
        limits,
        startedAt,
      );
    }
    const buffer = read.buffer;
    const sha256 = read.sha256;
    if (!buffer.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
      return this.failure('not_a_pdf', sha256, limits, startedAt);
    }

    const tempPath = path.join(
      os.tmpdir(),
      `veille-pdf-${crypto.randomUUID()}.pdf`,
    );
    try {
      fs.writeFileSync(tempPath, buffer, { mode: 0o600 });
      return await this.extractFile(tempPath, {
        sha256,
        limits,
        startedAt,
      });
    } finally {
      try {
        if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
      } catch {
        // Fichier temporaire déjà supprimé.
      }
    }
  }

  /**
   * Lit un objet du stockage en mémoire, avec plafond de taille et empreinte
   * SHA-256 calculée sur les octets réellement lus.
   */
  async readBuffer(
    reference: string,
    maxBytes: number,
  ): Promise<{
    ok: boolean;
    buffer: Buffer | null;
    sha256: string | null;
    reason: PdfExtractionReason | null;
  }> {
    let key: string;
    try {
      key = parseStorageReference(reference).key;
    } catch {
      return { ok: false, buffer: null, reason: 'file_missing', sha256: null };
    }

    let read;
    try {
      read = await this.storage.download(key);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`[Storage] Lecture impossible (${reference}) : ${message}`);
      const unavailable =
        error instanceof StorageError &&
        (error.code === 'UNAVAILABLE' || error.code === 'BUCKET_MISSING');
      return {
        ok: false,
        buffer: null,
        reason: unavailable ? 'storage_unavailable' : 'file_missing',
        sha256: null,
      };
    }

    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    const hash = crypto.createHash('sha256');
    try {
      for await (const chunk of read.stream as AsyncIterable<Buffer>) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buffer.length;
        if (size > maxBytes) {
          tooLarge = true;
          break;
        }
        hash.update(buffer);
        chunks.push(buffer);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`[Storage] Flux interrompu (${reference}) : ${message}`);
      return { ok: false, buffer: null, reason: 'file_missing', sha256: null };
    } finally {
      if (tooLarge) {
        (read.stream as unknown as { destroy?: () => void }).destroy?.();
      }
    }

    const sha256 = hash.digest('hex');
    if (tooLarge) {
      return { ok: false, buffer: null, reason: 'too_large', sha256 };
    }
    if (size === 0) {
      return { ok: false, buffer: null, reason: 'empty_file', sha256 };
    }
    return { ok: true, buffer: Buffer.concat(chunks), sha256, reason: null };
  }

  /**
   * Analyse un fichier PDF déjà présent sur le disque (fichier temporaire
   * contrôlé). Utilisé par `extract()` et par les tests d'intégration.
   */
  async extractFile(
    filePath: string,
    context: {
      sha256: string | null;
      limits?: PdfExtractionLimits;
      startedAt?: number;
    },
  ): Promise<PdfExtractionResult> {
    const limits = context.limits ?? this.limits;
    const startedAt = context.startedAt ?? Date.now();
    const childPath = this.resolveChildPath();
    if (!childPath) {
      this.logger.error(
        '[PDF] Processus fils introuvable : compilez le backend (npm run build).',
      );
      return this.failure('extraction_failed', context.sha256, limits, startedAt);
    }

    await this.acquire(limits.concurrency);
    let payload: ChildPayload | { timeout: true } | { crash: true };
    try {
      payload = await this.runChild(childPath, filePath, limits);
    } finally {
      this.release();
    }

    if ('timeout' in payload) {
      return this.failure('timeout', context.sha256, limits, startedAt);
    }
    if ('crash' in payload) {
      return this.failure('extraction_failed', context.sha256, limits, startedAt);
    }
    if (!payload.ok) {
      const reason = this.mapChildCode(payload.code);
      return {
        ...this.base(reason, context.sha256, limits, startedAt),
        status: reason === 'password_protected' ? 'SKIPPED' : 'FAILED',
        totalPages: 0,
      };
    }

    const total = payload.total ?? 0;
    const pages = payload.pages ?? [];
    if (total > limits.maxPages) {
      return this.failure('too_many_pages', context.sha256, limits, startedAt, total);
    }

    const built = buildPdfText(
      pages.map((page) => ({ n: page.num, text: page.text })),
      { maxCharsPerPage: limits.maxCharsPerPage, maxChars: limits.maxChars },
    );

    // ─── OCR réel des pages sans couche texte (scans) ─────────────────────
    // Si tesseract/pdftoppm sont disponibles, les pages vides sont
    // reconnues et réinjectées dans l'assemblage (offsets recalculés).
    // Sinon, comportement historique inchangé ci-dessous.
    if (this.ocr && built.emptyPages.length > 0) {
      try {
        const ocrPages = await this.ocr.ocrPdfPages(filePath, built.emptyPages);
        if (ocrPages.length > 0) {
          const textByPage = new Map(pages.map((page) => [page.num, page.text]));
          for (const ocrPage of ocrPages) {
            if (ocrPage.text && ocrPage.text.trim().length >= 8) {
              textByPage.set(ocrPage.n, ocrPage.text);
            }
          }
          const merged = [...textByPage.entries()]
            .sort(([a], [b]) => a - b)
            .map(([n, text]) => ({ n, text }));
          const rebuilt = buildPdfText(merged, {
            maxCharsPerPage: limits.maxCharsPerPage,
            maxChars: limits.maxChars,
          });
          if (rebuilt.text.length > built.text.length) {
            if (rebuilt.text.length === 0) {
              // Jamais atteint (garde-fou) : rebuilt.text > built.text >= 0.
              void rebuilt;
            } else {
              return {
                status: 'DONE',
                reason: null,
                text: rebuilt.text,
                totalPages: total,
                extractedPages: rebuilt.pages.length,
                emptyPages: rebuilt.emptyPages,
                totalCharacters: rebuilt.totalCharacters,
                truncated: rebuilt.truncated,
                ocrRequired: rebuilt.emptyPages.length > 0,
                pages: rebuilt.pages,
                sha256: context.sha256,
                durationMs: Date.now() - startedAt,
                extractor: `${PDF_EXTRACTOR_NAME}+ocr`,
                extractorVersion: PDF_EXTRACTOR_VERSION,
                limits,
              };
            }
          }
        }
      } catch (error) {
        this.logger.warn(
          `[OCR] Reconnaissance abandonnée, repli extraction native : ${(error as Error).message}`,
        );
      }
    }

    if (built.text.length === 0) {
      const result = this.base('no_text_layer', context.sha256, limits, startedAt);
      return {
        ...result,
        status: 'SKIPPED',
        totalPages: total,
        extractedPages: built.pages.length,
        emptyPages: built.emptyPages,
        pages: built.pages,
        ocrRequired: true,
        durationMs: Date.now() - startedAt,
      };
    }

    return {
      status: 'DONE',
      reason: null,
      text: built.text,
      totalPages: total,
      extractedPages: built.pages.length,
      emptyPages: built.emptyPages,
      totalCharacters: built.totalCharacters,
      truncated: built.truncated,
      ocrRequired: false,
      pages: built.pages,
      sha256: context.sha256,
      durationMs: Date.now() - startedAt,
      extractor: PDF_EXTRACTOR_NAME,
      extractorVersion: PDF_EXTRACTOR_VERSION,
      limits,
    };
  }

  /** Lance le processus fils et applique le délai maximal. */
  private runChild(
    childPath: string,
    filePath: string,
    limits: PdfExtractionLimits,
  ): Promise<ChildPayload | { timeout: true } | { crash: true }> {
    return new Promise((resolve) => {
      const child = fork(childPath, [JSON.stringify({ filePath, maxPages: limits.maxPages })], {
        silent: true,
        execArgv: [`--max-old-space-size=${limits.memoryMb}`],
      });
      let settled = false;
      const finish = (value: ChildPayload | { timeout: true } | { crash: true }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // Processus déjà terminé.
        }
        finish({ timeout: true });
      }, limits.timeoutMs);

      child.on('message', (message: ChildPayload) => finish(message));
      child.on('error', () => finish({ crash: true }));
      child.on('exit', () => finish({ crash: true }));
      // Les journaux du fils ne doivent pas polluer la sortie du serveur.
      child.stdout?.resume();
      child.stderr?.resume();
    });
  }

  /** Chemin du processus fils compilé (source compilée ou `dist/`). */
  private resolveChildPath(): string | null {
    const candidates = [
      path.join(__dirname, CHILD_ENTRY),
      path.join(process.cwd(), 'dist', 'pdf-extraction', CHILD_ENTRY),
      path.join(process.cwd(), 'dist', 'src', 'pdf-extraction', CHILD_ENTRY),
    ];
    return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
  }

  private mapChildCode(code?: string): PdfExtractionReason {
    switch (code) {
      case 'password_protected':
        return 'password_protected';
      case 'empty_file':
        return 'empty_file';
      case 'corrupt':
        return 'corrupt';
      default:
        return 'extraction_failed';
    }
  }

  private base(
    reason: PdfExtractionReason,
    sha256: string | null,
    limits: PdfExtractionLimits,
    startedAt: number,
  ): PdfExtractionResult {
    return {
      status: 'FAILED' as PdfExtractionStatus,
      reason,
      text: '',
      totalPages: 0,
      extractedPages: 0,
      emptyPages: [],
      totalCharacters: 0,
      truncated: false,
      ocrRequired: false,
      pages: [],
      sha256,
      durationMs: Date.now() - startedAt,
      extractor: PDF_EXTRACTOR_NAME,
      extractorVersion: PDF_EXTRACTOR_VERSION,
      limits,
    };
  }

  private failure(
    reason: PdfExtractionReason,
    sha256: string | null,
    limits: PdfExtractionLimits,
    startedAt: number,
    totalPages = 0,
  ): PdfExtractionResult {
    const skipped =
      reason === 'too_large' || reason === 'too_many_pages' || reason === 'password_protected';
    return {
      ...this.base(reason, sha256, limits, startedAt),
      status: skipped ? 'SKIPPED' : 'FAILED',
      totalPages,
    };
  }

  private async acquire(concurrency: number): Promise<void> {
    if (this.active < concurrency) {
      this.active++;
      return;
    }
    await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.active++;
  }

  private release(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.waiting.shift();
    if (next) next();
  }
}

function readInt(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
}
