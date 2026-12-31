/**
 * Couche service CRAAP V1 — API RÉELLE.
 *
 * Routes utilisées (voir `docs/API_CRAAP_V1.md`, aucune route inventée) :
 * - GET  /projects/:projectId/craap/evaluations?page&limit&state&monitoring_type
 * - GET  /projects/:projectId/craap/documents/:processedItemId/evaluations
 * - GET  /projects/:projectId/craap/documents/:processedItemId/evaluations/latest
 * - GET  /projects/:projectId/craap/documents/:processedItemId/effective
 * - GET  /projects/:projectId/craap/evaluations/:evaluationId
 * - POST /projects/:projectId/craap/evaluations/:evaluationId/reviews
 * - routes existantes de lecture des documents et du projet.
 *
 * Aucun mock n'est utilisé dans le parcours normal. L'identité de l'acteur
 * vient du JWT côté backend. Aucune réussite n'est simulée.
 */
import api, { formatApiError, getApiErrorStatus } from "./api";
import { CraapDtoError } from "./craapMapper";
import type {
  CraapCorrectionDraft,
  CraapEffectiveStateValue,
  CraapEvaluation,
  CraapEvaluationDetail,
  CraapListFilters,
  CraapListResult,
  CraapMonitoringTypeValue,
  CraapReview,
  CraapReviewActionValue,
  CraapSignalsResponse,
} from "../types/craap";
import {
  mapCorrectionDraft,
  mapCraapDetail,
  mapCraapDocument,
  mapCraapEffective,
  mapCraapEvaluation,
  mapCraapListResponse,
  mapCraapReview,
  newIdempotencyKey,
  type CraapDocumentInfo,
} from "./craapMapper";

/** Le parcours normal utilise exclusivement l'API réelle. */
export const CRAAP_MODE_MOCK = false;

export type CraapErrorKind =
  | "AUTH"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "VALIDATION"
  | "INVALID_RESPONSE"
  | "NETWORK"
  | "SERVER"
  | "UNKNOWN";

export interface CraapApiErrorInfo {
  kind: CraapErrorKind;
  status?: number;
  message: string;
}

/** Traduit une erreur HTTP en message compréhensible et en catégorie. */
export function describeCraapError(error: unknown): CraapApiErrorInfo {
  // P0.4 : une réponse API mal formée n'est PAS un problème réseau. Le mapper
  // lève CraapDtoError quand un champ attendu est absent ou invalide.
  if (error instanceof CraapDtoError) {
    return {
      kind: "INVALID_RESPONSE",
      message: `Réponse CRAAP inattendue du serveur (champ : ${error.field}). Réessayez ; si le problème persiste, contactez l’administrateur.`,
    };
  }
  const status = getApiErrorStatus(error);
  const message = formatApiError(error, "Erreur inattendue du service CRAAP.");
  if (status === undefined) {
    return { kind: "NETWORK", message };
  }
  if (status === 400) {
    return {
      kind: "VALIDATION",
      status,
      message: `Données refusées par le serveur : ${message}`,
    };
  }
  if (status === 401) {
    return {
      kind: "AUTH",
      status,
      message: "Session expirée ou non authentifiée. Reconnectez-vous.",
    };
  }
  if (status === 403) {
    return {
      kind: "FORBIDDEN",
      status,
      message:
        "Action refusée : seuls les rôles PROPRIETAIRE ou MANAGER peuvent valider, rejeter ou corriger une évaluation CRAAP.",
    };
  }
  if (status === 404) {
    return {
      kind: "NOT_FOUND",
      status,
      message:
        "Élément introuvable : le document ou l’évaluation n’existe pas.",
    };
  }
  if (status === 409) {
    return { kind: "CONFLICT", status, message };
  }
  if (status >= 500) {
    return { kind: "SERVER", status, message };
  }
  return { kind: "UNKNOWN", status, message };
}

async function getDocumentInfo(
  projectId: string,
  processedItemId: string,
  monitoringType: string,
): Promise<CraapDocumentInfo> {
  const response = await api.get(`/processed-items/${processedItemId}`);
  return mapCraapDocument(response.data, monitoringType);
}

async function getProjectMonitoringType(projectId: string): Promise<{
  name: string;
  monitoringType: string;
}> {
  const response = await api.get(`/projects/${projectId}`);
  const project = response.data?.project ?? response.data;
  return {
    name: project?.nom ?? project?.name ?? "Projet",
    monitoringType:
      project?.monitoring_type ?? project?.monitoringType ?? "STRATEGIC",
  };
}

export interface CraapReviewRequest {
  projectId: string;
  processedItemId: string;
  craapEvaluationId: string;
  action: CraapReviewActionValue;
  comment?: string | null;
  draft?: CraapCorrectionDraft;
  idempotencyKey?: string;
}

export interface CraapReviewResponse {
  created: boolean;
  review: CraapReview;
  correctedEvaluationId: string | null;
}

export const craapService = {
  getReliability: (projectId: string) => api.get(`/projects/${projectId}/craap/reliability`),
  /**
   * Documents du projet ayant au moins une évaluation CRAAP, avec pagination,
   * filtres et compteurs calculés par le serveur (P0.2).
   *
   * Un seul appel HTTP par page : plus de requête `latest`/`effective` par
   * document. Les compteurs portent sur tous les documents évalués du projet,
   * pas seulement sur la page courante.
   */
  async listEvaluations(
    projectId: string,
    filters: CraapListFilters = {},
    page = 1,
    limit = 20,
  ): Promise<CraapListResult> {
    const params: Record<string, string | number> = { page, limit };
    if (filters.state) params.state = filters.state;
    if (filters.monitoringType) params.monitoring_type = filters.monitoringType;

    const response = await api.get(
      `/projects/${projectId}/craap/evaluations`,
      { params },
    );
    return mapCraapListResponse(response.data, projectId);
  },

  /** Détail complet : document, toutes les évaluations, état effectif. */
  async getEvaluationDetail(
    projectId: string,
    evaluationId: string,
  ): Promise<CraapEvaluationDetail> {
    const evaluationResponse = await api.get(
      `/projects/${projectId}/craap/evaluations/${evaluationId}`,
    );
    const evaluation = mapCraapEvaluation(evaluationResponse.data);
    const project = await getProjectMonitoringType(projectId);

    const [document, evaluationsResponse, effectiveResponse] =
      await Promise.all([
        getDocumentInfo(
          projectId,
          evaluation.processedItemId,
          project.monitoringType,
        ),
        api.get(
          `/projects/${projectId}/craap/documents/${evaluation.processedItemId}/evaluations`,
        ),
        api.get(
          `/projects/${projectId}/craap/documents/${evaluation.processedItemId}/effective`,
        ),
      ]);

    return mapCraapDetail({
      document,
      projectId,
      evaluations: Array.isArray(evaluationsResponse.data)
        ? evaluationsResponse.data
        : [],
      effective: mapCraapEffective(effectiveResponse.data),
    });
  },

  /**
   * Évaluations d'un document (de la plus récente à la plus ancienne),
   * lues depuis la route existante `GET …/documents/:processedItemId/evaluations`.
   * Un document sans évaluation renvoie un tableau vide (jamais une invention).
   */
  async listDocumentEvaluations(
    projectId: string,
    processedItemId: string,
  ): Promise<CraapEvaluation[]> {
    const response = await api.get(
      `/projects/${projectId}/craap/documents/${processedItemId}/evaluations`,
    );
    if (!Array.isArray(response.data)) {
      throw new CraapDtoError("evaluations");
    }
    return response.data.map((item: unknown) =>
      mapCraapEvaluation((item ?? {}) as Record<string, unknown>),
    );
  },

  /** État effectif seul (recalcul après une action humaine). */
  async getEffective(projectId: string, processedItemId: string) {
    const response = await api.get(
      `/projects/${projectId}/craap/documents/${processedItemId}/effective`,
    );
    return mapCraapEffective(response.data);
  },

  /**
   * Valider, rejeter ou corriger. Aucune donnée n'est simulée : la réponse du
   * backend (ou son erreur) est renvoyée telle quelle.
   */
  async submitReview(input: CraapReviewRequest): Promise<CraapReviewResponse> {
    const payload: Record<string, unknown> = {
      projectId: input.projectId,
      // Exigé par le serveur, qui vérifie que l'évaluation appartient au document.
      processedItemId: input.processedItemId,
      craapEvaluationId: input.craapEvaluationId,
      action: input.action,
      comment: input.comment?.trim() ? input.comment.trim() : undefined,
      idempotencyKey: input.idempotencyKey ?? newIdempotencyKey(),
    };
    if (input.action === "CORRECTED") {
      if (!input.draft) {
        throw new Error("Brouillon de correction manquant.");
      }
      payload.correctedEvaluation = mapCorrectionDraft(input.draft);
    }
    const response = await api.post(
      `/projects/${input.projectId}/craap/evaluations/${input.craapEvaluationId}/reviews`,
      payload,
    );
    const body = response.data ?? {};
    const review = mapCraapReview(body.review);
    return {
      created: body.created === true,
      review,
      correctedEvaluationId: review.correctedEvaluationId,
    };
  },

  /**
   * Déclenche l'évaluation déterministe CRAAP d'un document (signaux
   * Currency/Relevance et dimensions inconnues). Idempotente côté serveur.
   */
  async evaluateDocument(
    projectId: string,
    processedItemId: string,
  ): Promise<{ created: boolean; evaluationId?: string; skippedReason?: string }> {
    const response = await api.post(
      `/projects/${projectId}/craap/documents/${processedItemId}/evaluations/auto`,
    );
    return response.data ?? {};
  },

  /** Proposition IA (Autorité, Exactitude, Objectif), à valider ou corriger. */
  async proposeWithLlm(projectId: string, processedItemId: string): Promise<void> {
    await api.post(
      `/projects/${projectId}/craap/documents/${processedItemId}/evaluations/llm`,
      undefined,
      { timeout: 320000 },
    );
  },

  /** Signaux déterministes Currency / Relevance d'un document. */
  async getSignals(
    projectId: string,
    processedItemId: string,
  ): Promise<CraapSignalsResponse> {
    const response = await api.get<CraapSignalsResponse>(
      `/projects/${projectId}/craap/documents/${processedItemId}/signals`,
    );
    return response.data;
  },
};

export type CraapListFilterState = CraapEffectiveStateValue | "";
export type CraapListFilterMonitoring = CraapMonitoringTypeValue | "";
