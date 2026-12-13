import { Injectable, Logger } from '@nestjs/common';
import {
  PdfExtractionReason,
  PdfExtractionResult,
  PdfExtractionLimits,
} from './pdf-extraction.types';
import { PdfExtractorService } from './pdf-extractor.service';
import { buildPdfText } from './pdf-text';
import {
  OoxmlError,
  decodeTextFile,
  extractDocxText,
  isDocxSignature,
} from './ooxml-text';

export type DocumentKind = 'pdf' | 'docx' | 'txt' | 'unsupported';

/** Extensions prises en charge pour l'extraction du texte. */
export const DOCUMENT_EXTENSIONS: Record<string, DocumentKind> = {
  '.pdf': 'pdf',
  '.docx': 'docx',
  '.txt': 'txt',
  '.md': 'txt',
  '.csv': 'txt',
};

/**
 * Point d'entrée unique de l'extraction du texte.
 *
 * Les deux parcours (upload manuel, collecte automatique) passent par ce
 * service : une seule logique, un seul format de résultat, un seul jeu de
 * statuts. Les PDF sont analysés dans un processus fils ; les DOCX et les
 * fichiers texte, plus simples, sont lus en mémoire avec des bornes strictes.
 */
@Injectable()
export class DocumentExtractorService {
  private readonly logger = new Logger(DocumentExtractorService.name);

  constructor(private readonly pdf: PdfExtractorService) {}

  /** Type de document déduit de l'extension de la référence. */
  kindOf(reference: string): DocumentKind {
    const match = /(\.[A-Za-z0-9]+)(?:\?.*)?$/.exec(String(reference || ''));
    if (!match) return 'unsupported';
    return DOCUMENT_EXTENSIONS[match[1].toLowerCase()] ?? 'unsupported';
  }

  get limits(): PdfExtractionLimits {
    return this.pdf.limits;
  }

  async extract(reference: string): Promise<PdfExtractionResult> {
    const kind = this.kindOf(reference);
    if (kind === 'pdf') return this.pdf.extract(reference);
    if (kind === 'unsupported') {
      return this.unsupported(reference, 'unsupported_type');
    }
    return this.extractPlain(reference, kind);
  }

  /** DOCX et fichiers texte : lecture bornée, sans processus fils. */
  private async extractPlain(
    reference: string,
    kind: Exclude<DocumentKind, 'pdf' | 'unsupported'>,
  ): Promise<PdfExtractionResult> {
    const limits = this.limits;
    const startedAt = Date.now();
    const read = await this.pdf.readBuffer(reference, limits.maxBytes);
    if (!read.ok || !read.buffer) {
      const reason = read.reason ?? 'file_missing';
      return this.result(limits, startedAt, kind, {
        status: reason === 'too_large' ? 'SKIPPED' : 'FAILED',
        reason,
        sha256: read.sha256,
      });
    }
    const buffer = read.buffer;

    let rawText: string;
    try {
      if (kind === 'docx') {
        if (!isDocxSignature(buffer.subarray(0, 4))) {
          return this.result(limits, startedAt, kind, {
            status: 'FAILED',
            reason: 'corrupt',
            sha256: read.sha256,
          });
        }
        rawText = extractDocxText(buffer);
      } else {
        // Un fichier texte ne doit pas contenir d'octet nul : signe d'un
        // binaire renommé.
        if (buffer.subarray(0, 4_096).includes(0)) {
          return this.result(limits, startedAt, kind, {
            status: 'FAILED',
            reason: 'corrupt',
            sha256: read.sha256,
          });
        }
        rawText = decodeTextFile(buffer);
      }
    } catch (error) {
      const reason: PdfExtractionReason =
        error instanceof OoxmlError
          ? error.code === 'too_large'
            ? 'too_large'
            : 'corrupt'
          : 'extraction_failed';
      this.logger.warn(
        `[Extraction] ${kind.toUpperCase()} illisible (${reference}) : ${(error as Error).message}`,
      );
      return this.result(limits, startedAt, kind, {
        status: reason === 'too_large' ? 'SKIPPED' : 'FAILED',
        reason,
        sha256: read.sha256,
      });
    }

    const built = buildPdfText([{ n: 1, text: rawText }], {
      maxCharsPerPage: limits.maxChars,
      maxChars: limits.maxChars,
    });

    if (built.text.length === 0) {
      return this.result(limits, startedAt, kind, {
        status: 'SKIPPED',
        reason: 'no_text_layer',
        sha256: read.sha256,
        pages: built.pages,
        totalPages: 1,
      });
    }

    return {
      status: 'DONE',
      reason: null,
      text: built.text,
      totalPages: 1,
      extractedPages: 1,
      emptyPages: built.emptyPages,
      totalCharacters: built.totalCharacters,
      truncated: built.truncated,
      ocrRequired: false,
      pages: built.pages,
      sha256: read.sha256,
      durationMs: Date.now() - startedAt,
      extractor: kind === 'docx' ? 'ooxml' : 'text',
      extractorVersion: kind === 'docx' ? '1' : '1',
      limits,
    };
  }

  private unsupported(
    reference: string,
    reason: PdfExtractionReason,
  ): PdfExtractionResult {
    return this.result(this.limits, Date.now(), 'unsupported', {
      status: 'FAILED',
      reason,
      sha256: null,
    });
  }

  private result(
    limits: PdfExtractionLimits,
    startedAt: number,
    kind: DocumentKind,
    input: {
      status: 'SKIPPED' | 'FAILED';
      reason: PdfExtractionReason;
      sha256: string | null;
      pages?: PdfExtractionResult['pages'];
      totalPages?: number;
    },
  ): PdfExtractionResult {
    return {
      status: input.status,
      reason: input.reason,
      text: '',
      totalPages: input.totalPages ?? 0,
      extractedPages: input.pages?.length ?? 0,
      emptyPages: [],
      totalCharacters: 0,
      truncated: false,
      ocrRequired: false,
      pages: input.pages ?? [],
      sha256: input.sha256,
      durationMs: Date.now() - startedAt,
      extractor: kind === 'pdf' ? 'pdf-parse' : kind === 'docx' ? 'ooxml' : kind === 'txt' ? 'text' : 'none',
      extractorVersion: '1',
      limits,
    };
  }
}
