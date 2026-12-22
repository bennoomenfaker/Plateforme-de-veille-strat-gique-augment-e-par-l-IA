/**
 * Service CRAAP mocké — RÉSERVÉ AUX TESTS ISOLÉS ET À LA VÉRIFICATION UI.
 *
 * Le parcours normal de l'application utilise `craapService.ts` (API réelle).
 * Ce module n'est importé que par `scripts/craap-ui-check.mjs`. Ses données
 * portent le préfixe « [MOCK] » et il n'écrit jamais rien.
 */
import type {
  CraapEffectiveStateValue,
  CraapEvaluationDetail,
  CraapEvaluationListItem,
  CraapListFilters,
  CraapListResult,
  CraapReview,
} from '../types/craap';
import {
  CRAAP_MOCK_DOCUMENTS,
  CRAAP_MOCK_EVALUATIONS,
  CRAAP_MOCK_PROJECTS,
  CRAAP_MOCK_REVIEWS,
  type CraapMockProject,
} from './craapMocks';
import { buildEffectiveResult, deriveEffectiveState } from '../utils/craap';

export class CraapMockError extends Error {
  readonly code: 'NOT_FOUND' | 'MOCK_READONLY' | 'MOCK_FAILURE' | 'FORBIDDEN';

  constructor(
    code: 'NOT_FOUND' | 'MOCK_READONLY' | 'MOCK_FAILURE' | 'FORBIDDEN',
    message: string,
  ) {
    super(message);
    this.name = 'CraapMockError';
    this.code = code;
  }
}

let mockFailure = false;

/** Outil de vérification QA : force l'état erreur de la couche mock. */
export function setCraapMockFailure(value: boolean): void {
  mockFailure = value;
}

const delay = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function maybeFail(): void {
  if (mockFailure) {
    throw new CraapMockError('MOCK_FAILURE', 'Erreur simulée du service CRAAP (mock).');
  }
}

export const craapMockService = {
  async listProjects(): Promise<CraapMockProject[]> {
    await delay();
    return [...CRAAP_MOCK_PROJECTS];
  },

  /**
   * Même contrat que l'API réelle (P0.2) : compteurs globaux, filtres et
   * pagination exécutés « côté serveur » simulé.
   */
  async listEvaluations(
    projectId: string,
    filters: CraapListFilters = {},
    page = 1,
    limit = 20,
  ): Promise<CraapListResult> {
    await delay();
    maybeFail();
    void projectId;
    const safePage = Number.isInteger(page) && page >= 1 ? page : 1;
    const safeLimit =
      Number.isInteger(limit) && limit >= 1 ? Math.min(limit, 100) : 20;

    const items: CraapEvaluationListItem[] = [];
    for (const doc of CRAAP_MOCK_DOCUMENTS) {
      const evaluations = CRAAP_MOCK_EVALUATIONS.filter(
        (e) => e.processedItemId === doc.documentId,
      );
      if (evaluations.length === 0) continue;
      const reviews = CRAAP_MOCK_REVIEWS.filter(
        (r) => r.processedItemId === doc.documentId,
      );
      const derived = deriveEffectiveState(reviews, evaluations);
      const latest = [...evaluations].sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt),
      )[0];
      const project = CRAAP_MOCK_PROJECTS.find((p) => p.id === doc.projectId);
      const row: CraapEvaluationListItem = {
        id: doc.documentId,
        projectId: doc.projectId,
        projectName: project?.name ?? 'Projet démo (mock)',
        title: doc.title,
        sourceName: doc.sourceName,
        publishedAt: doc.publishedAt,
        monitoringType: doc.monitoringType,
        evaluationId: latest.id,
        evaluatedAt: latest.createdAt,
        effectiveState: derived.state,
      };
      if (filters.projectId && row.projectId !== filters.projectId) continue;
      items.push(row);
    }

    const counts: Record<CraapEffectiveStateValue, number> = {
      NO_REVIEWS: 0,
      VALIDATED: 0,
      REJECTED: 0,
      CORRECTED: 0,
    };
    for (const row of items) counts[row.effectiveState] += 1;

    const filtered = items.filter((row) => {
      if (filters.state && row.effectiveState !== filters.state) return false;
      if (filters.monitoringType && row.monitoringType !== filters.monitoringType) {
        return false;
      }
      return true;
    });
    filtered.sort((a, b) => b.evaluatedAt.localeCompare(a.evaluatedAt));

    const total = filtered.length;
    const offset = (safePage - 1) * safeLimit;
    return {
      data: filtered.slice(offset, offset + safeLimit),
      total,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.ceil(total / safeLimit),
      counts,
    };
  },

  async getEvaluationDetail(
    projectId: string,
    evaluationId: string,
  ): Promise<CraapEvaluationDetail> {
    await delay();
    maybeFail();
    void projectId;
    let evaluation = CRAAP_MOCK_EVALUATIONS.find((e) => e.id === evaluationId);
    if (!evaluation) {
      const evaluations = CRAAP_MOCK_EVALUATIONS.filter(
        (e) => e.processedItemId === evaluationId,
      );
      evaluation = [...evaluations].sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt),
      )[0];
    }
    if (!evaluation) {
      throw new CraapMockError(
        'NOT_FOUND',
        `Évaluation CRAAP de démonstration introuvable (${evaluationId}).`,
      );
    }
    const doc = CRAAP_MOCK_DOCUMENTS.find(
      (d) => d.documentId === evaluation.processedItemId,
    );
    if (!doc) {
      throw new CraapMockError('NOT_FOUND', 'Document de démonstration introuvable.');
    }
    const evaluations = CRAAP_MOCK_EVALUATIONS.filter(
      (e) => e.processedItemId === doc.documentId,
    );
    const reviews = CRAAP_MOCK_REVIEWS.filter(
      (r) => r.processedItemId === doc.documentId,
    );
    return {
      document: {
        id: doc.documentId,
        title: doc.title,
        sourceName: doc.sourceName,
        publishedAt: doc.publishedAt,
        monitoringType: doc.monitoringType,
      },
      projectId: doc.projectId,
      evaluations,
      effective: buildEffectiveResult(evaluations, reviews),
    };
  },

  /** Aucune écriture n'est jamais simulée. */
  async submitReview(input: {
    craapEvaluationId: string;
    action: CraapReview['action'];
  }): Promise<never> {
    void input;
    throw new CraapMockError(
      'MOCK_READONLY',
      "Enregistrement indisponible en mode mock : aucune donnée n'est enregistrée.",
    );
  },
};
