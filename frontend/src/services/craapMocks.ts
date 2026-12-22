/**
 * DONNÉES DE DÉMONSTRATION (MOCK) — F1 CRAAP V1.
 * Aucune de ces données ne provient de la base PostgreSQL ni de l'API.
 * Tous les identifiants sont préfixés `mock-` et les titres portent [MOCK].
 * Ne jamais présenter ces valeurs comme des données réelles.
 */
import type {
  CraapAnchor,
  CraapCorrectionDraft,
  CraapDimension,
  CraapDimensionOriginValue,
  CraapEvaluation,
  CraapEvaluationOriginValue,
  CraapMonitoringTypeValue,
  CraapReview,
  CraapStatusValue,
} from '../types/craap';

export interface CraapMockProject {
  id: string;
  name: string;
}

export interface CraapMockDocumentRow {
  documentId: string;
  title: string;
  sourceName: string;
  publishedAt: string | null;
  monitoringType: CraapMonitoringTypeValue;
  projectId: string;
}
export const CRAAP_MOCK_PROJECTS: CraapMockProject[] = [
  { id: 'mock-project-a', name: 'Projet démo A (mock)' },
  { id: 'mock-project-b', name: 'Projet démo B (mock)' },
];

export const CRAAP_MOCK_DOCUMENTS: CraapMockDocumentRow[] = [
  {
    documentId: 'mock-item-0001',
    title: '[MOCK] Note technologique sur les batteries sodium-ion',
    sourceName: 'Source démo A (mock)',
    publishedAt: '2026-06-15T09:00:00.000Z',
    monitoringType: 'TECHNOLOGICAL',
    projectId: 'mock-project-a',
  },
  {
    documentId: 'mock-item-0002',
    title: '[MOCK] Projet de règlement européen sur les données industrielles',
    sourceName: 'Source démo B (mock)',
    publishedAt: '2026-10-01T08:30:00.000Z',
    monitoringType: 'REGULATORY_LEGAL',
    projectId: 'mock-project-a',
  },
  {
    documentId: 'mock-item-0003',
    title: '[MOCK] Communiqué concurrentiel sur une nouvelle usine',
    sourceName: 'Source démo C (mock)',
    publishedAt: '2025-03-20T14:00:00.000Z',
    monitoringType: 'COMPETITIVE',
    projectId: 'mock-project-a',
  },
  {
    documentId: 'mock-item-0004',
    title: '[MOCK] Étude scientifique sur les matériaux composites',
    sourceName: 'Source démo D (mock)',
    publishedAt: '2026-08-11T11:15:00.000Z',
    monitoringType: 'SCIENTIFIC',
    projectId: 'mock-project-b',
  },
  {
    documentId: 'mock-item-0005',
    title: '[MOCK] Rapport stratégique sur la chaîne d’approvisionnement',
    sourceName: 'Source démo E (mock)',
    publishedAt: '2026-11-28T07:45:00.000Z',
    monitoringType: 'STRATEGIC',
    projectId: 'mock-project-b',
  },
];

function anchor(
  field: string,
  quote: string | null,
  verificationStatus: CraapAnchor['verificationStatus'],
  note?: string,
): CraapAnchor {
  return {
    field,
    quote,
    ...(note ? { note } : {}),
    verified: verificationStatus === 'VERIFIED',
    verificationStatus,
  };
}

function dim(
  status: CraapStatusValue,
  score: number | null,
  rationale: string,
  origin: CraapDimensionOriginValue = 'RULE',
  anchors: CraapAnchor[] | null = null,
): CraapDimension {
  return { status, score, rationale, origin, anchors };
}

function evaluation(
  id: string,
  doc: CraapMockDocumentRow,
  overrides: {
    createdAt: string;
    origin: CraapEvaluationOriginValue;
    inputFingerprint: string;
    dimensions?: Partial<Record<'currency' | 'relevance' | 'authority' | 'accuracy' | 'purpose', CraapDimension>>;
  },
): CraapEvaluation {
  const defaults: Record<'currency' | 'relevance' | 'authority' | 'accuracy' | 'purpose', CraapDimension> = {
    currency: dim(
      'KNOWN',
      2,
      'Publication récente au regard de la fenêtre du projet.',
      'RULE',
      [anchor('published_at', null, 'NO_QUOTE', 'Date de publication utilisée')],
    ),
    relevance: dim(
      'KNOWN',
      2,
      'Qualification existante : décision KEEP (pertinence 2).',
      'RULE',
      [],
    ),
    authority: dim(
      'UNKNOWN',
      null,
      'Auteur non identifié dans le document.',
      'LLM',
      [],
    ),
    accuracy: dim(
      'KNOWN',
      1,
      'Faits principaux cohérents, sources primaires non jointes.',
      'LLM',
      [anchor('content_clean', 'Texte de démonstration présent dans le document', 'VERIFIED')],
    ),
    purpose: dim(
      'NOT_APPLICABLE',
      null,
      'Intention informative, aucun élément promotionnel détecté.',
      'LLM',
      [],
    ),
  };
  return {
    id,
    projectId: doc.projectId,
    processedItemId: doc.documentId,
    qualificationId: null,
    currency: overrides.dimensions?.currency ?? defaults.currency,
    relevance: overrides.dimensions?.relevance ?? defaults.relevance,
    authority: overrides.dimensions?.authority ?? defaults.authority,
    accuracy: overrides.dimensions?.accuracy ?? defaults.accuracy,
    purpose: overrides.dimensions?.purpose ?? defaults.purpose,
    unknowns: ['authority'],
    limitations: ['Donnée de démonstration (mock)'],
    origin: overrides.origin,
    inputFingerprint: overrides.inputFingerprint,
    rulesetVersion: 'craap-rules-v1',
    promptVersion: null,
    modelUsed: null,
    createdAt: overrides.createdAt,
    createdByUserId: 'mock-user-0001',
  };
}

const [doc1, doc2, doc3, doc4, doc5] = CRAAP_MOCK_DOCUMENTS;

export const CRAAP_MOCK_EVALUATIONS: CraapEvaluation[] = [
  evaluation('mock-eval-0101', doc1, {
    createdAt: '2026-12-10T09:00:00.000Z',
    origin: 'PROPOSED_RULE',
    inputFingerprint: 'mock-fp-0101',
  }),
  evaluation('mock-eval-0201', doc2, {
    createdAt: '2026-12-11T10:15:00.000Z',
    origin: 'PROPOSED_RULE',
    inputFingerprint: 'mock-fp-0201',
    dimensions: {
      currency: dim(
        'UNKNOWN',
        null,
        'Date de publication absente ou invalide.',
        'RULE',
        [anchor('published_at', null, 'SOURCE_UNAVAILABLE')],
      ),
    },
  }),
  evaluation('mock-eval-0301', doc3, {
    createdAt: '2026-12-12T08:40:00.000Z',
    origin: 'PROPOSED_MIXED',
    inputFingerprint: 'mock-fp-0301',
    dimensions: {
      purpose: dim(
        'KNOWN',
        0,
        'Contenu promotionnel explicite (communiqué commercial).',
        'HUMAN',
        [anchor('content_clean', 'Citation de démonstration promotionnelle', 'VERIFIED')],
      ),
    },
  }),
  // Doc 4 : A corrigée en B, état effectif CORRECTED -> B effective.
  evaluation('mock-eval-0401', doc4, {
    createdAt: '2026-12-13T09:00:00.000Z',
    origin: 'PROPOSED_LLM',
    inputFingerprint: 'mock-fp-0401',
    dimensions: {
      accuracy: dim('KNOWN', 0, 'Proposition initiale trop sévère.', 'LLM', []),
    },
  }),
  evaluation('mock-eval-0402', doc4, {
    createdAt: '2026-12-13T14:30:00.000Z',
    origin: 'HUMAN_CORRECTION',
    inputFingerprint: 'mock-fp-0402',
    dimensions: {
      accuracy: dim(
        'KNOWN',
        2,
        'Corrigé par un reviewer : sources primaires citées dans le document.',
        'HUMAN',
        [anchor('content_clean', 'Texte de démonstration présent dans le document', 'VERIFIED')],
      ),
    },
  }),
  // Doc 5 : A corrigée en B, puis B validée -> état effectif VALIDATED -> B effective.
  evaluation('mock-eval-0501', doc5, {
    createdAt: '2026-12-14T09:00:00.000Z',
    origin: 'PROPOSED_MIXED',
    inputFingerprint: 'mock-fp-0501',
    dimensions: {
      currency: dim('KNOWN', 1, 'Proposition initiale : publication jugée ancienne.', 'LLM', []),
    },
  }),
  evaluation('mock-eval-0502', doc5, {
    createdAt: '2026-12-14T11:00:00.000Z',
    origin: 'HUMAN_CORRECTION',
    inputFingerprint: 'mock-fp-0502',
    dimensions: {
      currency: dim(
        'KNOWN',
        2,
        'Corrigé : la date de publication est récente.',
        'HUMAN',
        [anchor('published_at', null, 'NO_QUOTE', 'Date de publication utilisée')],
      ),
    },
  }),
];

function review(
  id: string,
  overrides: Partial<CraapReview> & Pick<CraapReview, 'craapEvaluationId' | 'action' | 'createdAt'>,
): CraapReview {
  const evaluationRow = CRAAP_MOCK_EVALUATIONS.find(
    (e) => e.id === overrides.craapEvaluationId,
  )!;
  const base: Omit<CraapReview, keyof Pick<CraapReview, 'craapEvaluationId' | 'action' | 'createdAt'>> = {
    id,
    projectId: evaluationRow.projectId,
    processedItemId: evaluationRow.processedItemId,
    reviewerUserId: 'mock-user-0002',
    reviewerName: 'Reviewer démo (mock)',
    comment: null,
    idempotencyKey: `mock-idem-${id}`,
    correctedEvaluationId: null,
    ...overrides,
  };
  return {
    ...base,
    craapEvaluationId: overrides.craapEvaluationId,
    action: overrides.action,
    createdAt: overrides.createdAt,
  } as CraapReview;
}

export const CRAAP_MOCK_REVIEWS: CraapReview[] = [
  // Doc 2 : VALIDATED.
  review('mock-review-0001', {
    craapEvaluationId: 'mock-eval-0201',
    action: 'VALIDATED',
    comment: 'Proposition cohérente.',
    createdAt: '2026-12-11T12:00:00.000Z',
  }),
  // Doc 3 : VALIDATED puis REJECTED -> aucune évaluation effective.
  review('mock-review-0002', {
    craapEvaluationId: 'mock-eval-0301',
    action: 'VALIDATED',
    createdAt: '2026-12-12T10:00:00.000Z',
  }),
  review('mock-review-0003', {
    craapEvaluationId: 'mock-eval-0301',
    action: 'REJECTED',
    comment: 'Revirement : le contenu est hors périmètre du projet.',
    createdAt: '2026-12-12T11:30:00.000Z',
  }),
  // Doc 4 : CORRECTED uniquement -> évaluation corrigée effective.
  review('mock-review-0004', {
    craapEvaluationId: 'mock-eval-0401',
    action: 'CORRECTED',
    comment: 'Correction du score Accuracy après relecture.',
    correctedEvaluationId: 'mock-eval-0402',
    createdAt: '2026-12-13T14:30:00.000Z',
  }),
  // Doc 5 : CORRECTED puis VALIDATED sur l'évaluation corrigée.
  review('mock-review-0005', {
    craapEvaluationId: 'mock-eval-0501',
    action: 'CORRECTED',
    comment: 'Correction du score Currency.',
    correctedEvaluationId: 'mock-eval-0502',
    createdAt: '2026-12-14T11:00:00.000Z',
  }),
  review('mock-review-0006', {
    craapEvaluationId: 'mock-eval-0502',
    action: 'VALIDATED',
    comment: 'Validation de la correction.',
    createdAt: '2026-12-14T13:00:00.000Z',
  }),
];

export const CRAAP_MOCK_CORRECTION_DRAFT: CraapCorrectionDraft = {
  qualificationId: 'mock-qualification-0001',
  currency: { status: 'KNOWN', score: 2, rationale: 'Brouillon de correction (mock).' },
  relevance: { status: 'KNOWN', score: 2, rationale: 'Brouillon de correction (mock).' },
  authority: { status: 'UNKNOWN', score: null, rationale: 'Non identifié (mock).' },
  accuracy: { status: 'KNOWN', score: 1, rationale: 'Brouillon de correction (mock).' },
  purpose: { status: 'NOT_APPLICABLE', score: null, rationale: 'Non applicable (mock).' },
};
