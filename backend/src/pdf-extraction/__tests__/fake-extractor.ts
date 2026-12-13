import { DEFAULT_PDF_LIMITS } from '../pdf-extraction.types';

/**
 * Extracteur factice pour les tests qui ne portent pas sur l'extraction.
 * Il renvoie un texte court mais non vide, comme un PDF numérique simple.
 */
export function fakePdfExtraction(text = 'Contenu extrait pour le test.') {
  return {
    status: 'DONE' as const,
    reason: null,
    text,
    totalPages: 1,
    extractedPages: 1,
    emptyPages: [],
    totalCharacters: text.length,
    truncated: false,
    ocrRequired: false,
    pages: [{ n: 1, start: 0, end: text.length, chars: text.length, empty: false }],
    sha256: 'a'.repeat(64),
    durationMs: 1,
    extractor: 'pdf-parse',
    extractorVersion: '2.4.5',
    limits: DEFAULT_PDF_LIMITS,
  };
}

export function fakeDocumentExtractor(text?: string) {
  return {
    limits: DEFAULT_PDF_LIMITS,
    extract: jest.fn().mockResolvedValue(fakePdfExtraction(text)),
    kindOf: jest.fn().mockReturnValue('pdf'),
  } as any;
}
