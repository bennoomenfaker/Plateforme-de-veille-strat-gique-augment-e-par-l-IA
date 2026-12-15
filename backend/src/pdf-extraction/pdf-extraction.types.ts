/**
 * Contrat de l'extraction PDF.
 *
 * Le résultat est **structuré** : il décrit ce qui a été lu page par page, avec
 * des offsets exacts sur le texte de référence. Aucun numéro de page n'est
 * inventé : une page est citée parce que pdf.js a renvoyé son texte.
 *
 * Trois états seulement, distincts du statut de stockage et du statut de
 * qualification :
 *  - `DONE`    : du texte exploitable a été extrait (troncature possible) ;
 *  - `SKIPPED` : le document ne peut pas être exploité sans autre traitement
 *                (mot de passe, OCR, limites) ;
 *  - `FAILED`  : le fichier est inutilisable (absent, corrompu, échec technique).
 */

export const PDF_EXTRACTOR_NAME = 'pdf-parse' as const;
export const PDF_EXTRACTOR_VERSION = '2.4.5' as const;

export type PdfExtractionStatus = 'DONE' | 'SKIPPED' | 'FAILED';

export type PdfExtractionReason =
  | 'password_protected'
  | 'no_text_layer'
  | 'too_large'
  | 'too_many_pages'
  | 'corrupt'
  | 'empty_file'
  | 'timeout'
  | 'file_missing'
  | 'storage_unavailable'
  | 'not_a_pdf'
  | 'unsupported_type'
  | 'extraction_failed';

export interface PdfExtractionLimits {
  /** Taille maximale du fichier lu depuis le stockage. */
  maxBytes: number;
  /** Nombre maximal de pages analysées. */
  maxPages: number;
  /** Caractères conservés par page. */
  maxCharsPerPage: number;
  /** Caractères conservés au total. */
  maxChars: number;
  /** Durée maximale du processus fils. */
  timeoutMs: number;
  /** Mémoire du processus fils (Mo). */
  memoryMb: number;
  /** Extractions simultanées. */
  concurrency: number;
}

/** Limites par défaut, issues de l'audit d'extraction PDF. */
export const DEFAULT_PDF_LIMITS: PdfExtractionLimits = {
  maxBytes: 30 * 1024 * 1024,
  maxPages: 500,
  maxCharsPerPage: 20_000,
  maxChars: 2_000_000,
  timeoutMs: 60_000,
  memoryMb: 512,
  concurrency: 2,
};

/** Une page du texte de référence, avec ses offsets absolus. */
export interface PdfPageRange {
  /** Numéro de page dans le PDF, à partir de 1. */
  n: number;
  /** Index du premier caractère de la page dans `text`. */
  start: number;
  /** Index de fin, exclusif (`text.slice(start, end) === texte de la page`). */
  end: number;
  chars: number;
  /** Page sans texte dans le PDF (le plus souvent une image scannée). */
  empty: boolean;
}

export interface PdfExtractionResult {
  status: PdfExtractionStatus;
  reason: PdfExtractionReason | null;
  /** Texte de référence : pages concaténées, séparées par `\n\n`. */
  text: string;
  totalPages: number;
  extractedPages: number;
  emptyPages: number[];
  totalCharacters: number;
  truncated: boolean;
  ocrRequired: boolean;
  pages: PdfPageRange[];
  sha256: string | null;
  durationMs: number;
  /** `pdf-parse` pour un PDF, `ooxml` pour un DOCX, `text` pour un TXT. */
  extractor: string;
  extractorVersion: string;
  limits: PdfExtractionLimits;
}

/**
 * Résumé compact stocké dans `RawItem.metadata.pdf` et `metadata.pdf` du
 * `ProcessedItem`. Il ne contient jamais le texte : celui-ci vit dans
 * `content_raw`.
 */
export interface PdfMetadataSummary {
  extractor: string;
  extractorVersion: string;
  extractedAt: string;
  sha256: string | null;
  filePath: string;
  status: PdfExtractionStatus;
  reason: PdfExtractionReason | null;
  totalPages: number;
  extractedPages: number;
  emptyPages: number[];
  totalCharacters: number;
  truncated: boolean;
  ocrRequired: boolean;
  widthLimitPages: number;
  durationMs: number;
  pages: PdfPageRange[];
}

/** Résumé lisible par `content-quality` et par l'API. */
export function toPdfMetadataSummary(
  result: PdfExtractionResult,
  filePath: string,
): PdfMetadataSummary {
  return {
    extractor: result.extractor,
    extractorVersion: result.extractorVersion,
    extractedAt: new Date().toISOString(),
    sha256: result.sha256,
    filePath,
    status: result.status,
    reason: result.reason,
    totalPages: result.totalPages,
    extractedPages: result.extractedPages,
    emptyPages: result.emptyPages,
    totalCharacters: result.totalCharacters,
    truncated: result.truncated,
    ocrRequired: result.ocrRequired,
    widthLimitPages: result.limits.maxPages,
    durationMs: result.durationMs,
    pages: result.pages,
  };
}

/** Message court pour l'utilisateur, jamais technique. */
export function describePdfStatus(
  status: PdfExtractionStatus,
  reason: PdfExtractionReason | null,
): string {
  switch (reason) {
    case 'password_protected':
      return 'PDF protégé par un mot de passe : contenu non lisible.';
    case 'no_text_layer':
      return 'PDF sans couche texte (scan) : OCR nécessaire.';
    case 'too_large':
      return 'PDF trop volumineux pour être analysé.';
    case 'too_many_pages':
      return 'PDF trop long : nombre de pages au-delà de la limite.';
    case 'corrupt':
      return 'PDF corrompu : contenu illisible.';
    case 'empty_file':
      return 'Fichier vide.';
    case 'storage_unavailable':
      return 'Stockage temporairement indisponible : texte non extrait.';
    case 'timeout':
      return "L'analyse du PDF a dépassé le temps maximal.";
    case 'file_missing':
      return 'Fichier original introuvable dans le stockage.';
    case 'not_a_pdf':
      return "Le fichier n'est pas un PDF.";
    case 'unsupported_type':
      return 'Type de document non pris en charge.';
    case 'extraction_failed':
      return "L'extraction du texte a échoué.";
    default:
      return status === 'DONE'
        ? 'Texte extrait.'
        : 'Extraction terminée sans texte exploitable.';
  }
}
