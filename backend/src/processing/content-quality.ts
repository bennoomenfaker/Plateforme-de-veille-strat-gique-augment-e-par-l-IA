/**
 * T-4.4 — classification des contenus vides ou incomplets (logique pure).
 *
 * Objectif : distinguer, **avant** la qualification, un document exploitable
 * d'un document vide, réduit à son titre, trop court, constitué de navigation
 * ou d'une page d'erreur. Aucun document n'est supprimé : la classification est
 * stockée dans `ProcessedItem.metadata.content_quality` et le statut de
 * traitement reste `SKIPPED` pour les contenus non exploitables.
 *
 * Les seuils sont volontairement conservateurs. Un document n'est déclaré
 * incomplet que si plusieurs signaux concordent, afin de ne pas écarter une
 * brève légitime.
 */

export const CONTENT_QUALITY_VERSION = 't4.4-v1';

/** Seuils documentés (T-4.4). Toute modification doit être versionnée. */
export const CONTENT_QUALITY_THRESHOLDS = {
  /** En dessous, le corps est considéré comme absent. */
  emptyBodyChars: 10,
  /** En dessous, un corps présent n'est qu'un titre répété. */
  titleOnlyBodyChars: 40,
  /** Longueur minimale d'un titre pour parler de « titre seul ». */
  titleOnlyMinTitleChars: 10,
  /**
   * Plancher dur : en dessous, le document n'est pas exploitable et reste
   * `SKIPPED`. Choisi bas pour ne pas écarter les brèves courtes mais réelles.
   */
  minContentChars: 40,
  /**
   * Seuil recommandé : entre le plancher et cette valeur, le document est
   * conservé et qualifié, mais signalé comme `below_recommended_chars` pour la
   * mesure du bruit (indicateur, pas exclusion).
   */
  recommendedContentChars: 200,
  /** Au-delà, on ne cherche plus de page d'erreur / de navigation. */
  maxBoilerplateChars: 1500,
  /** Une page d'erreur réelle est courte : au-delà, c'est un article. */
  maxExtractionFailureChars: 400,
  /** Nombre de marqueurs distincts pour qualifier une page de navigation. */
  minBoilerplateMarkers: 3,
  /** Seuil réduit quand le document est très court. */
  shortBoilerplateChars: 500,
  shortBoilerplateMarkers: 2,
  /** Densité de séparateurs `|` / `»` typiques d'un menu. */
  navigationSeparatorCount: 8,
} as const;

export type ContentQualityStatus =
  | 'OK'
  | 'EMPTY'
  | 'TITLE_ONLY'
  | 'TOO_SHORT'
  | 'BOILERPLATE'
  | 'EXTRACTION_FAILED'
  /** PDF sans couche texte (scan) : OCR nécessaire, aucun texte à qualifier. */
  | 'NO_TEXT_LAYER'
  /** Document au-delà des limites d'analyse (taille, pages, mot de passe). */
  | 'PDF_LIMIT'
  /** Fichier attaché mais aucune extraction enregistrée (document antérieur). */
  | 'EXTRACTION_MISSING';

export interface ContentQualityMetrics {
  titleChars: number;
  bodyChars: number;
  effectiveChars: number;
  wordCount: number;
  boilerplateMarkers: number;
  /** Conservé mais plus court que le seuil recommandé (indicateur, pas bruit). */
  belowRecommendedChars: boolean;
}

export interface ContentQualityAssessment {
  status: ContentQualityStatus;
  /** Vrai si le document ne doit pas être qualifié (statut `SKIPPED`). */
  excludedFromQualification: boolean;
  reasons: string[];
  metrics: ContentQualityMetrics;
  version: typeof CONTENT_QUALITY_VERSION;
}

/**
 * Résultat d'extraction tel qu'enregistré dans `metadata.pdf`.
 * Le statut d'extraction est distinct du statut de stockage et du statut de
 * qualification : cette structure ne porte que l'extraction.
 */
export interface ContentQualityPdfInfo {
  status?: 'DONE' | 'SKIPPED' | 'FAILED' | string | null;
  reason?: string | null;
  ocrRequired?: boolean;
  totalPages?: number;
  totalCharacters?: number;
  truncated?: boolean;
}

export interface ContentQualityInput {
  title?: string | null;
  /** Corps nettoyé (HTML retiré), tel qu'il sera stocké. */
  body?: string | null;
  /** Un fichier (PDF, upload) est rattaché au document. */
  hasFile?: boolean;
  /** Résultat d'extraction du fichier rattaché, quand il existe. */
  pdf?: ContentQualityPdfInfo | null;
}

/**
 * Marqueurs forts de page d'erreur ou de contenu non rendu. Ils ne sont
 * appliqués qu'aux documents courts : un article qui parle du « 404 » reste un
 * article.
 */
const EXTRACTION_FAILURE_MARKERS: RegExp[] = [
  /enable javascript/i,
  /javascript (?:is )?(?:required|disabled)/i,
  /access denied/i,
  /403 forbidden/i,
  /404 not found/i,
  /page not found/i,
  /page introuvable/i,
  /\bcaptcha\b/i,
  /are you a robot/i,
  /service (?:temporarily )?unavailable/i,
  /too many requests/i,
  /contenu (?:indisponible|non disponible)/i,
];

/**
 * Formules de navigation, de consentement ou de paywall. Une seule occurrence
 * ne suffit jamais : il faut plusieurs marqueurs distincts.
 */
const BOILERPLATE_MARKERS: RegExp[] = [
  /accept(?:er)? (?:les )?cookies?/i,
  /nous utilisons des cookies/i,
  /cookie (?:policy|settings|preferences)/i,
  /s'?abonner/i,
  /abonnez[- ]vous/i,
  /déjà abonné/i,
  /newsletter/i,
  /mentions légales/i,
  /politique de confidentialité/i,
  /conditions générales/i,
  /tous droits réservés/i,
  /suivez[- ]nous/i,
  /partager sur/i,
  /contenu sponsorisé/i,
  /espace publicitaire/i,
  /se connecter/i,
  /créer un compte/i,
  /aller au contenu/i,
  /retour à l'accueil/i,
];

const WORD_PATTERN = /[\p{L}\p{N}]+/gu;

function countWords(text: string): number {
  return (text.match(WORD_PATTERN) || []).length;
}

function countDistinctMarkers(text: string, markers: RegExp[]): number {
  return markers.reduce((count, marker) => count + (marker.test(text) ? 1 : 0), 0);
}

function countNavigationSeparators(text: string): number {
  const pipes = (text.match(/\s\|\s/g) || []).length;
  const guillemets = (text.match(/»/g) || []).length;
  return pipes + guillemets;
}

/**
 * Classe un document. Ne lève jamais : un corps absent est simplement classé
 * `EMPTY` ou `TITLE_ONLY`.
 */
export function assessContentQuality(
  input: ContentQualityInput,
): ContentQualityAssessment {
  const title = (input.title || '').trim();
  const body = (input.body || '').trim();
  const hasFile = Boolean(input.hasFile);
  const pdf = input.pdf ?? null;

  // Un fichier attaché ne prouve jamais que son contenu est exploitable.
  // Le statut d'extraction décide, et il est prioritaire sur le reste.
  if (hasFile && pdf) {
    if (pdf.status === 'FAILED') {
      return build(
        'EXTRACTION_FAILED',
        [`pdf_${pdf.reason || 'failed'}`],
        title,
        body,
        0,
        true,
      );
    }
    if (pdf.status === 'SKIPPED') {
      if (pdf.reason === 'no_text_layer' || pdf.ocrRequired) {
        return build('NO_TEXT_LAYER', ['pdf_no_text_layer'], title, body, 0, true);
      }
      return build(
        'PDF_LIMIT',
        [`pdf_${pdf.reason || 'limit'}`],
        title,
        body,
        0,
        true,
      );
    }
    if (
      pdf.status === 'DONE' &&
      body.length < CONTENT_QUALITY_THRESHOLDS.emptyBodyChars
    ) {
      // Extraction annoncée réussie mais texte absent après nettoyage :
      // jamais de qualification sur un contenu vide.
      return build('NO_TEXT_LAYER', ['pdf_extraction_without_text'], title, body, 0, true);
    }
  }

  // Fichier rattaché sans résultat d'extraction (document antérieur à
  // l'étape 3) : aucun contenu ne doit être qualifié à l'aveugle.
  if (hasFile && !pdf && body.length < CONTENT_QUALITY_THRESHOLDS.emptyBodyChars) {
    return build('EXTRACTION_MISSING', ['file_without_extraction'], title, body, 0, true);
  }

  if (body.length < CONTENT_QUALITY_THRESHOLDS.emptyBodyChars) {
    if (title.length === 0) {
      return build('EMPTY', ['no_title_no_body'], title, body, 0, true);
    }
    return build('TITLE_ONLY', ['body_empty'], title, body, 0, true);
  }

  if (body.length < CONTENT_QUALITY_THRESHOLDS.titleOnlyBodyChars) {
    if (
      title.length >= CONTENT_QUALITY_THRESHOLDS.titleOnlyMinTitleChars &&
      body.toLowerCase() === title.toLowerCase()
    ) {
      return build('TITLE_ONLY', ['title_repeated_as_body'], title, body, 0, true);
    }
  }

  if (body.length < CONTENT_QUALITY_THRESHOLDS.maxExtractionFailureChars) {
    const failureMarkers = countDistinctMarkers(body, EXTRACTION_FAILURE_MARKERS);
    if (failureMarkers > 0) {
      return build(
        'EXTRACTION_FAILED',
        ['extraction_failure_marker'],
        title,
        body,
        failureMarkers,
        true,
      );
    }
  }

  if (body.length < CONTENT_QUALITY_THRESHOLDS.maxBoilerplateChars) {
    const markerCount = countDistinctMarkers(body, BOILERPLATE_MARKERS);
    const navigationCount = countNavigationSeparators(body);
    const markersEnough =
      markerCount >= CONTENT_QUALITY_THRESHOLDS.minBoilerplateMarkers ||
      (body.length < CONTENT_QUALITY_THRESHOLDS.shortBoilerplateChars &&
        markerCount >= CONTENT_QUALITY_THRESHOLDS.shortBoilerplateMarkers);
    const looksLikeMenu =
      navigationCount >= CONTENT_QUALITY_THRESHOLDS.navigationSeparatorCount &&
      body.length < CONTENT_QUALITY_THRESHOLDS.maxBoilerplateChars;

    if (markersEnough || looksLikeMenu) {
      return build(
        'BOILERPLATE',
        looksLikeMenu ? ['navigation_menu'] : ['boilerplate_markers'],
        title,
        body,
        markerCount + navigationCount,
        true,
      );
    }
  }

  const effectiveChars = Math.max(body.length, title.length);
  if (effectiveChars < CONTENT_QUALITY_THRESHOLDS.minContentChars) {
    return build('TOO_SHORT', ['below_min_content_chars'], title, body, 0, true);
  }

  const reasons =
    effectiveChars < CONTENT_QUALITY_THRESHOLDS.recommendedContentChars
      ? ['below_recommended_chars']
      : [];
  return build('OK', reasons, title, body, 0, false);
}

function build(
  status: ContentQualityStatus,
  reasons: string[],
  title: string,
  body: string,
  boilerplateMarkers: number,
  excludedFromQualification: boolean,
): ContentQualityAssessment {
  const effectiveChars = Math.max(body.length, title.length);
  return {
    status,
    excludedFromQualification,
    reasons,
    metrics: {
      titleChars: title.length,
      bodyChars: body.length,
      effectiveChars,
      wordCount: countWords(body.length > 0 ? body : title),
      boilerplateMarkers,
      belowRecommendedChars:
        status === 'OK' &&
        effectiveChars < CONTENT_QUALITY_THRESHOLDS.recommendedContentChars,
    },
    version: CONTENT_QUALITY_VERSION,
  };
}
