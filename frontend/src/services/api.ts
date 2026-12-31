import axios from 'axios';

/** Message d'erreur lisible (réseau, validation Nest, etc.) */
export function formatApiError(err: unknown, fallback: string): string {
  if (!axios.isAxiosError(err)) {
    return fallback;
  }
  if (!err.response) {
    if (err.code === 'ERR_NETWORK' || err.message?.includes('Network')) {
      return "Impossible de joindre l'API. Démarrez le backend (port 3000) puis relancez le frontend.";
    }
    return err.message || fallback;
  }
  const data = err.response.data as { message?: string | string[] } | undefined;
  const msg = data?.message;
  if (Array.isArray(msg)) return msg.join(', ');
  if (typeof msg === 'string' && msg.trim()) return msg;
  if (err.response.status === 403) {
    return "Accès refusé : vous n'avez pas les droits nécessaires sur cette ressource.";
  }
  if (err.response.status === 404) {
    return 'Ressource introuvable.';
  }
  if (err.response.status >= 500) {
    return 'Erreur serveur. Vérifiez les logs du backend et que la base de données est migrée.';
  }
  return fallback;
}

/** Statut HTTP d'une erreur axios, quand elle provient d'une réponse serveur. */
export function getApiErrorStatus(err: unknown): number | undefined {
  return axios.isAxiosError(err) ? err.response?.status : undefined;
}

/**
 * Client HTTP.
 *
 * Authentification par cookies `HttpOnly` : aucun jeton n'est lisible en
 * JavaScript. `withCredentials` transmet les cookies de session.
 * Les méthodes qui modifient l'état envoient l'en-tête CSRF (double
 * soumission) lu depuis le cookie `va_csrf`, volontairement non `HttpOnly`.
 */
const api = axios.create({
  baseURL: '/api',
  withCredentials: true,
});

function readCookie(name: string): string | null {
  const match = document.cookie.match(
    new RegExp('(?:^|; )' + name.replace(/[.$?*|{}()[\]\\\/^]/g, '\\$&') + '=([^;]*)'),
  );
  return match ? decodeURIComponent(match[1]) : null;
}

const SAFE_METHODS = new Set(['get', 'head', 'options']);

api.interceptors.request.use((config) => {
  const method = (config.method ?? 'get').toLowerCase();
  if (!SAFE_METHODS.has(method)) {
    const csrf = readCookie('va_csrf');
    if (csrf) config.headers['X-CSRF-Token'] = csrf;
  }
  return config;
});

/**
 * Sur 401 : tente un renouvellement (cookie de refresh) puis rejoue la requête.
 * `skipAuthRefresh` évite la boucle pendant l'amorçage de session.
 */
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    if (
      error.response?.status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      !originalRequest.skipAuthRefresh
    ) {
      originalRequest._retry = true;
      try {
        await api.post('/auth/refresh', {}, { skipAuthRefresh: true } as any);
        return api(originalRequest);
      } catch {
        if (!window.location.pathname.startsWith('/login')) {
          window.location.href = '/login';
        }
      }
    }
    return Promise.reject(error);
  }
);

export default api;

// --- 1. AUTH ---
export const authService = {
  login: (email: string, password: string) =>
    api.post('/auth/login', { email, mot_de_passe: password }),
  register: (data: any) => api.post('/auth/register', data),
  registerOrg: (data: any) => api.post('/auth/register/organisation', data),
  logout: () => api.post('/auth/logout', {}),
  me: () => api.get('/auth/me'),
  updateProfile: (data: any) => api.patch('/auth/profile', data),
  changePassword: (data: any) => api.patch('/auth/change-password', data),
  uploadAvatar: (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return api.post('/auth/profile/avatar', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  forgotPassword: (email: string) => api.post('/auth/forgot-password', { email }),
  resetPassword: (token: string, new_password: string) =>
    api.post('/auth/reset-password', { token, new_password }),
};

// --- 2. PROJECTS ---
export const projectsService = {
  getAll: () => api.get('/projects'),
  getArchived: () => api.get('/projects/archived'),
  getById: (id: string) => api.get(`/projects/${id}`),
  create: (data: any) => api.post('/projects', data),
  update: (id: string, data: any) => api.patch(`/projects/${id}`, data),
  delete: (id: string) => api.delete(`/projects/${id}`),
  archive: (id: string) => api.patch(`/projects/${id}/archive`),
  duplicate: (id: string) => api.post(`/projects/${id}/duplicate`),
};

// --- 3. ORGANISATIONS ---
export const orgService = {
  getMyOrg: () => api.get('/organisations/me'),
  getMembers: (orgId: string) => api.get(`/organisations/${orgId}/membres`),
  inviteMember: (orgId: string, data: any) =>
    api.post(`/organisations/${orgId}/invite`, data),
  removeMember: (orgId: string, memberId: string) =>
    api.delete(`/organisations/${orgId}/membres/${memberId}`),
  updateMemberRole: (orgId: string, memberId: string, role: string) =>
    api.patch(`/organisations/${orgId}/membres/${memberId}/role`, { role }),
  updateMemberStatus: (orgId: string, memberId: string, statut: string) =>
    api.patch(`/organisations/${orgId}/membres/${memberId}/status`, { statut }),
  regenerateJoinCodes: (orgId: string) =>
    api.post(`/organisations/${orgId}/regenerate-codes`),
};

// --- 4. SOURCES ---
export const sourcesService = {
  getByProject: (projectId: string) => api.get(`/sources/project/${projectId}`),
  create: (data: any) => api.post('/sources', data),
  delete: (id: string) => api.delete(`/sources/${id}`),
};

// --- 5. COLLECTION PLANS ---
export const collectionPlansService = {
  getByProject: (projectId: string) =>
    api.get(`/collection-plans?projectId=${projectId}`),
  getById: (id: string) => api.get(`/collection-plans/${id}`),
  create: (data: any) => api.post('/collection-plans', data),
  update: (id: string, data: any) => api.put(`/collection-plans/${id}`, data),
  delete: (id: string) => api.delete(`/collection-plans/${id}`),
  triggerCollection: (id: string) =>
    api.post(`/collection-plans/${id}/collect`),
  reorder: (hypothesisId: string, orderedIds: string[]) =>
    api.put(`/hypotheses/${hypothesisId}/collection-plans/reorder`, { orderedIds }),
};

export const collectionPlanService = {
  ...collectionPlansService,
  getJobs: (planId: string) => api.get(`/collection-plans/${planId}/jobs`),
  getJobById: (jobId: string) => api.get(`/collection-jobs/${jobId}`),
  getRawItems: (planId: string, page = 1, limit = 15) =>
    api.get(`/collection-plans/${planId}/raw-items`, { params: { page, limit } }),
  addSource: (planId: string, data: any) =>
    api.post(`/collection-plans/${planId}/sources`, data),
  updateSource: (planId: string, sourceId: string, data: any) =>
    api.patch(`/collection-plans/${planId}/sources/${sourceId}`, data),
  replaceSourceSecret: (planId: string, sourceId: string, newSecret: string) =>
    api.put(`/collection-plans/${planId}/sources/${sourceId}/secret`, {
      new_secret: newSecret,
    }),
  removeSource: (sourceId: string) =>
    api.delete(`/collection-plans/sources/${sourceId}`),
  addKeyword: (planId: string, data: any) =>
    api.post(`/collection-plans/${planId}/keywords`, data),
  removeKeyword: (keywordId: string) =>
    api.delete(`/collection-plans/keywords/${keywordId}`),
  run: (planId: string) => api.post(`/collection-plans/${planId}/run`),
  // Lot 3 : relance ciblée d'un job échoué — le backend ne recollete que
  // les sources FAILED du job d'origine et crée un nouveau job persisté.
  retryJob: (jobId: string) => api.post(`/collection-jobs/${jobId}/retry`),
};

// --- 6. COLLECTION ENGINE ---
export const collectionService = {
  triggerManual: (planId: string) =>
    api.post(`/collection-plans/${planId}/run`),
  getJobsByPlan: (planId: string) =>
    api.get(`/collection-plans/${planId}/jobs`),
};

/** Comptes n8n/webhook : jeton renvoyé uniquement à la création/rotation. */
export const connectedAccountsService = {
  list: () => api.get('/collection-engine/connected-accounts'),
  create: (data: { provider: 'N8N'; label: string }) =>
    api.post('/collection-engine/connected-accounts', data),
  setActive: (id: string, is_active: boolean) =>
    api.patch(`/collection-engine/connected-accounts/${id}`, { is_active }),
  rotateToken: (id: string) =>
    api.post(`/collection-engine/connected-accounts/${id}/rotate-token`),
  remove: (id: string) =>
    api.delete(`/collection-engine/connected-accounts/${id}`),
};

// --- 7. RAW ITEMS ---
export const rawItemsService = {
  getByProject: (projectId: string, page = 1, limit = 20) =>
    api.get(`/projects/${projectId}/raw-items`, { params: { page, limit } }),
  getByPlan: (planId: string) =>
    api.get(`/collection-plans/${planId}/raw-items`),
};

// --- 8. PROCESSING (Sprint 4) ---
// Routes backend réelles : /projects/:id/process | /projects/:id/processed-items | /projects/:id/processing-stats
export const processingService = {
  getStats: (projectId: string) =>
    api.get(`/projects/${projectId}/processing-stats`),

  getByProject: (
    projectId: string,
    page = 1,
    limit = 20,
    lang?: string,
    sourceType?: string,
  ) =>
    api.get(`/projects/${projectId}/processed-items`, {
      params: { page, limit, language: lang, source_type: sourceType },
    }),

  processProject: (projectId: string) =>
    api.post(`/projects/${projectId}/process`),

  processByPlan: (planId: string) =>
    api.post(`/collection-plans/${planId}/process`),

  getByPlan: (planId: string, page = 1, limit = 20) =>
    api.get(`/collection-plans/${planId}/processed-items`, {
      params: { page, limit },
    }),

  getById: (id: string) =>
    api.get(`/processed-items/${id}`),
};

// --- 8b. QUALIFICATION (T-5.7) ---
// Consultation, qualification unitaire et re-qualification bornée d'un projet.
// Aucune route de modification de décision : l'historique est append-only.
export const qualificationService = {
  getSummary: (projectId: string) =>
    api.get(`/projects/${projectId}/qualifications/summary`),

  getList: (
    projectId: string,
    params: {
      page?: number;
      limit?: number;
      decision?: string;
      geo_decision?: string;
      search?: string;
    } = {},
  ) => api.get(`/projects/${projectId}/qualifications`, { params }),

  getById: (projectId: string, qualificationId: string) =>
    api.get(`/projects/${projectId}/qualifications/${qualificationId}`),

  getLatestForItem: (projectId: string, processedItemId: string) =>
    api.get(
      `/projects/${projectId}/processed-items/${processedItemId}/qualification`,
    ),

  qualifyItem: (projectId: string, processedItemId: string) =>
    api.post(
      `/projects/${projectId}/processed-items/${processedItemId}/qualify`,
    ),

  run: (
    projectId: string,
    options: { limit?: number; onlyStale?: boolean } = {},
  ) => api.post(`/projects/${projectId}/qualifications/run`, options),

  // Validation humaine des documents REVIEW (append-only, distincte du moteur).
  getReviewQueue: (
    projectId: string,
    params: { page?: number; limit?: number; search?: string } = {},
  ) => api.get(`/projects/${projectId}/qualifications/review`, { params }),

  getReviewDetail: (projectId: string, qualificationId: string) =>
    api.get(
      `/projects/${projectId}/qualifications/review/${qualificationId}`,
    ),

  approveReview: (projectId: string, qualificationId: string, comment?: string) =>
    api.post(
      `/projects/${projectId}/qualifications/${qualificationId}/approve`,
      { comment: comment ?? undefined },
    ),

  rejectReview: (projectId: string, qualificationId: string, comment: string) =>
    api.post(
      `/projects/${projectId}/qualifications/${qualificationId}/reject`,
      { comment },
    ),

  getEvaluationMetrics: (projectId: string) =>
    api.get(`/projects/${projectId}/qualifications/evaluation`),
};

// --- 8c. BRUIT (T-6.2 / P7) ---
// Lecture seule : les compteurs proviennent des documents et journaux déjà
// persistés. Aucune statistique n'est calculée côté frontend.
export const noiseService = {
  getStats: (
    projectId: string,
    params: { plan_id?: string; from?: string; to?: string } = {},
  ) => api.get(`/projects/${projectId}/noise-stats`, { params }),
};

// --- 8e. CONFIGURATION DE QUALIFICATION (T-5.13) ---
// CRUD éditable des mots-clés (REQUIRED / CONTEXT / EXCLUDED) et des
// concurrents. Toute écriture incrémente `qualification_config_version` et
// rend les décisions existantes obsolètes jusqu'à `qualificationService.run`.
export interface KeywordInput {
  phrase: string;
  group: "REQUIRED" | "CONTEXT" | "EXCLUDED";
  weight?: number;
  language?: string;
  aliases?: string[];
  match_mode?: "CONTAINS" | "WORD" | "EXACT";
  is_active?: boolean;
}

export interface CompetitorInput {
  name: string;
  aliases?: string[];
  type?: "DIRECT" | "INDIRECT";
  website?: string | null;
  is_active?: boolean;
}

export const projectConfigService = {
  getSummary: (projectId: string) =>
    api.get(`/projects/${projectId}/qualification-config`),
  getSettings: (projectId: string) =>
    api.get(`/projects/${projectId}/qualification-config/settings`),
  updateSettings: (projectId: string, data: Record<string, unknown>) =>
    api.patch(`/projects/${projectId}/qualification-config/settings`, data),
  getQcvSettings: (projectId: string) =>
    api.get(`/projects/${projectId}/qcv-config`),
  updateQcvSettings: (projectId: string, data: Record<string, unknown>) =>
    api.patch(`/projects/${projectId}/qcv-config`, data),

  listKeywords: (
    projectId: string,
    params: { group?: string; active?: boolean } = {},
  ) => api.get(`/projects/${projectId}/keywords`, { params }),

  createKeyword: (projectId: string, body: KeywordInput) =>
    api.post(`/projects/${projectId}/keywords`, body),

  updateKeyword: (
    projectId: string,
    keywordId: string,
    body: Partial<KeywordInput>,
  ) => api.patch(`/projects/${projectId}/keywords/${keywordId}`, body),

  deleteKeyword: (projectId: string, keywordId: string) =>
    api.delete(`/projects/${projectId}/keywords/${keywordId}`),

  listCompetitors: (projectId: string) =>
    api.get(`/projects/${projectId}/competitors`),

  createCompetitor: (projectId: string, body: CompetitorInput) =>
    api.post(`/projects/${projectId}/competitors`, body),

  updateCompetitor: (
    projectId: string,
    competitorId: string,
    body: Partial<CompetitorInput>,
  ) => api.patch(`/projects/${projectId}/competitors/${competitorId}`, body),

  deleteCompetitor: (projectId: string, competitorId: string) =>
    api.delete(`/projects/${projectId}/competitors/${competitorId}`),
};

// --- 8d. FIABILITÉ DES SOURCES (P8-A) ---// Registre global A–E + dérogations par projet. `UNKNOWN` est un état réel,
// jamais converti en note implicite.
export const sourceRegistryService = {
  list: () => api.get('/source-registry'),
  getByDomain: (domain: string) =>
    api.get(`/source-registry/${encodeURIComponent(domain)}`),
  getOverride: (projectId: string, domain: string) =>
    api.get(
      `/source-registry/projects/${projectId}/override/${encodeURIComponent(domain)}`,
    ),
  setOverride: (
    projectId: string,
    domain: string,
    data: { reliability_grade?: string; reliability_score?: number; justification: string },
  ) =>
    api.put(
      `/source-registry/projects/${projectId}/override/${encodeURIComponent(domain)}`,
      data,
    ),
  listAdmiralty: (projectId: string) => api.get(`/source-registry/admiralty/projects/${projectId}`),
  evaluateAdmiralty: (projectId: string, data: { sourceName: string; reliability: string; credibility: number; rationale: string }) =>
    api.put(`/source-registry/admiralty/projects/${projectId}`, data),
};

// --- 8e. DÉFINITIONS D'ÉTIQUETTES (T-5.10) ---
export const taggingService = {
  listDefinitions: (projectId: string, dimension?: string) =>
    api.get(`/projects/${projectId}/tag-definitions`, {
      params: dimension ? { dimension } : undefined,
    }),
  seedDefinitions: (projectId: string) =>
    api.post(`/projects/${projectId}/tag-definitions/seed`),
  upsertDefinition: (projectId: string, data: any) =>
    api.post(`/projects/${projectId}/tag-definitions`, data),
  deleteDefinition: (projectId: string, definitionId: string) =>
    api.delete(`/projects/${projectId}/tag-definitions/${definitionId}`),
  listTags: (projectId: string, evidenceId: string) =>
    api.get(`/projects/${projectId}/evidences/${evidenceId}/tags`),
  /**
   * P1-01 : le corps ne porte ni `source` ni `validated`. La provenance est
   * imposée par la route (proposition automatique → RULE, ajout analyste →
   * ANALYST) et la validation n'existe que via `validateTag`.
   */
  proposeTags: (
    projectId: string,
    evidenceId: string,
    data: {
      tags: Array<Record<string, unknown>>;
      requireDefinition?: boolean;
      strict?: boolean;
    },
  ) => api.post(`/projects/${projectId}/evidences/${evidenceId}/tags`, data),
  addAnalystTags: (
    projectId: string,
    evidenceId: string,
    data: {
      tags: Array<Record<string, unknown>>;
      requireDefinition?: boolean;
      strict?: boolean;
    },
  ) =>
    api.post(`/projects/${projectId}/evidences/${evidenceId}/tags/analyst`, data),
  validateTag: (projectId: string, tagId: string, validated: boolean) =>
    api.patch(`/projects/${projectId}/tags/${tagId}/validation`, { validated }),
  deleteTag: (projectId: string, tagId: string) =>
    api.delete(`/projects/${projectId}/tags/${tagId}`),
};

// --- 9. UPLOAD ---
export const uploadService = {
  getByPlan: (planId: string) => api.get(`/uploads/plan/${planId}`),
  deletePdf: (rawItemId: string) => api.delete(`/uploads/raw-item/${rawItemId}`),
  openDocument: async (rawItemId: string) => {
    const res = await api.get(`/uploads/raw-item/${rawItemId}/file`, {
      responseType: 'blob',
    });
    const header = res.headers?.['content-type'];
    const contentType =
      typeof header === 'string' ? header : 'application/octet-stream';
    const blob = new Blob([res.data], { type: contentType });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  },
  uploadPdf: (...args: [projectId: string, planId: string, file: File] | [planId: string, file: File]) => {
    const hasProjectId = args.length === 3;
    const projectId = hasProjectId ? args[0] : undefined;
    const planId = hasProjectId ? args[1] : args[0];
    const file = hasProjectId ? args[2] : args[1];

    const formData = new FormData();
    formData.append('file', file);
    formData.append('plan_id', planId);
    if (projectId) {
      formData.append('project_id', projectId);
    }

    return api.post('/uploads/pdf', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
};

// --- 10. OBJECTIVES / AXES / HYPOTHESES ---
export const objectiveService = {
  getByProject: (projectId: string) =>
    api.get(`/projects/${projectId}/objectives`),
  create: (projectId: string, data: any) =>
    api.post(`/projects/${projectId}/objectives`, data),
  update: (projectId: string, id: string, data: any) =>
    api.put(`/projects/${projectId}/objectives/${id}`, data),
  delete: (projectId: string, id: string) =>
    api.delete(`/projects/${projectId}/objectives/${id}`),
  reorder: (projectId: string, orderedIds: string[]) =>
    api.put(`/projects/${projectId}/objectives/reorder`, { orderedIds }),
};

export const axisService = {
  create: (objectiveId: string, data: any) =>
    api.post(`/objectives/${objectiveId}/axes`, data),
  update: (objectiveId: string, id: string, data: any) =>
    api.put(`/objectives/${objectiveId}/axes/${id}`, data),
  delete: (objectiveId: string, id: string) =>
    api.delete(`/objectives/${objectiveId}/axes/${id}`),
  reorder: (objectiveId: string, orderedIds: string[]) =>
    api.put(`/objectives/${objectiveId}/axes/reorder`, { orderedIds }),
};

export const hypothesisService = {
  create: (axisId: string, data: any) =>
    api.post(`/axes/${axisId}/hypotheses`, data),
  update: (axisId: string, id: string, data: any) =>
    api.put(`/axes/${axisId}/hypotheses/${id}`, data),
  delete: (axisId: string, id: string) =>
    api.delete(`/axes/${axisId}/hypotheses/${id}`),
  reorder: (axisId: string, orderedIds: string[]) =>
    api.put(`/axes/${axisId}/hypotheses/reorder`, { orderedIds }),
};

// Aliases pour compatibilité avec les imports existants
export const objectivesService = objectiveService;
export const axesService = axisService;
export const hypothesesService = hypothesisService;

// --- 11. AI ENRICHMENT (Sprint 5) ---
// Routes backend réelles : /projects/:projectId/enrich | /projects/:projectId/enriched-items | etc.
export const aiEnrichmentService = {
  enrichProject: (projectId: string, hypothesisId?: string) =>
    api.post(`/projects/${projectId}/enrich`, {
      hypothesis_id: hypothesisId,
    }),

  enrichProjectForce: (projectId: string) =>
    api.post(`/projects/${projectId}/enrich?force=true`),

  retryFailed: (projectId: string, hypothesisId?: string) =>
    api.post(`/projects/${projectId}/enrich/retry-failed`, {
      hypothesis_id: hypothesisId,
    }),

  getAttempts: (projectId: string) =>
    api.get(`/projects/${projectId}/enrichment-attempts`),

  enrichByPlan: (planId: string) =>
    api.post(`/collection-plans/${planId}/enrich`),

  getByProject: (
    projectId: string,
    page = 1,
    limit = 20,
    hypothesisId?: string,
    impact?: string,
    minScore?: number,
  ) =>
    api.get(`/projects/${projectId}/enriched-items`, {
      params: {
        page,
        limit,
        hypothesis_id: hypothesisId || undefined,
        impact: impact || undefined,
        min_score: minScore,
      },
    }),

  getStats: (projectId: string) =>
    api.get(`/projects/${projectId}/enrichment-stats`),

  getJobs: (projectId: string, limit = 10) =>
    api.get(`/projects/${projectId}/enrichment-jobs`, {
      params: { limit },
    }),

  getHypothesisEvaluations: (projectId: string) =>
    api.get(`/projects/${projectId}/hypothesis-evaluations`),

  getHypothesisEvaluation: (hypothesisId: string) =>
    api.get(`/hypothesis-evaluations/${hypothesisId}`),

  getByProcessedItem: (processedItemId: string) =>
    api.get(`/processed-items/${processedItemId}/enriched`),

  getJobById: (jobId: string) =>
    api.get(`/enrichment-jobs/${jobId}`),

  cancelJob: (jobId: string) =>
    api.patch(`/enrichment-jobs/${jobId}/cancel`),
};

// --- 12. ALERTS ---
export const alertsService = {
  getMyAlerts: () => api.get('/alertes'),
  getProjectAlerts: (projectId: string) => api.get(`/alertes/project/${projectId}`),
  getUnreadCount: () => api.get('/alertes/unread'),
  markAsRead: (id: string) => api.patch(`/alertes/${id}/read`),
  markAllAsRead: () => api.patch('/alertes/read-all'),
  evaluateStrategic: (projectId: string) =>
    api.post(`/alertes/project/${projectId}/evaluate-strategic`),
  validateAlert: (projectId: string, alertId: string, validated: boolean) =>
    api.patch(`/alertes/project/${projectId}/${alertId}/validate`, { validated }),
  // Phase 4 Lot 2 : cycle de vie
  listLifecycle: (projectId: string, params?: Record<string, any>) =>
    api.get(`/alertes/project/${projectId}/lifecycle`, { params }),
  getDetail: (projectId: string, alertId: string) =>
    api.get(`/alertes/project/${projectId}/${alertId}/detail`),
  transition: (
    projectId: string,
    alertId: string,
    data: { action: string; reason?: string; assigned_to_id?: string },
  ) => api.post(`/alertes/project/${projectId}/${alertId}/transition`, data),
  // Phase 4 Lot 4 : historique des diffusions
  listDeliveries: (projectId: string, page = 1, limit = 20) =>
    api.get(`/alertes/project/${projectId}/deliveries`, { params: { page, limit } }),
};

// --- 12c. NOTIFICATIONS & DASHBOARDS PHASE 4 ---
export const notificationsService = {
  list: (params?: Record<string, any>) => api.get('/notifications', { params }),
  getUnreadCount: () => api.get('/notifications/unread'),
  markRead: (id: string) => api.patch(`/notifications/${id}/read`),
  markAllRead: () => api.patch('/notifications/read-all'),
  getPreferences: () => api.get('/notifications/preferences'),
  updatePreferences: (data: Record<string, any>) => api.patch('/notifications/preferences', data),
  getProjectDashboard: (projectId: string, since?: string) =>
    api.get(`/notifications/dashboard/project/${projectId}`, { params: since ? { since } : undefined }),
  getMyOverview: () => api.get('/notifications/dashboard/me'),
};

// --- 12b. ANALYSE (Sprint 7) ---
export const analyseService = {
  getDashboard: (projectId: string) => api.get(`/analyse/dashboard/${projectId}`),
  getResults: (projectId: string, page = 1, limit = 20, sentiment?: string) =>
    api.get(`/analyse/results/${projectId}`, {
      params: { page, limit, sentiment: sentiment && sentiment !== 'TOUS' ? sentiment : undefined },
    }),
  getStats: (projectId: string) => api.get(`/analyse/stats/${projectId}`),
  getUserDashboard: (params: {
    period?: string;
    startDate?: string;
    endDate?: string;
    compareStart?: string;
    compareEnd?: string;
    projectId?: string;
  }) => api.get('/analyse/user-dashboard', { params }),
};

// --- 12c. PREUVES (E2) ---
// Lecture seule : la note de fiabilité affichée est celle utilisée au moment
// de l'analyse. `exploitable` applique le seuil de pertinence du projet.
export const evidenceService = {
  list: (
    projectId: string,
    params: {
      page?: number;
      limit?: number;
      hypothesis_id?: string;
      reliability_grade?: string;
      polarity?: string;
      verified?: string;
      min_relevance?: number;
    } = {},
  ) => api.get(`/projects/${projectId}/evidence`, { params }),
  summary: (projectId: string) =>
    api.get(`/projects/${projectId}/evidence/summary`),
};

// --- 13. ADMIN ---
export const adminService = {
  getDashboard: () => api.get('/admin/dashboard'),
  getUsers: (page = 1, limit = 20) =>
    api.get('/admin/users', { params: { page, limit } }),
  updateUser: (id: string, data: any) => api.patch(`/admin/users/${id}`, data),
  suspendUser: (id: string) => api.patch(`/admin/users/${id}/suspend`),
  deleteUser: (id: string) => api.delete(`/admin/users/${id}`),
  getOrganisations: (page = 1, limit = 20) =>
    api.get('/admin/organisations', { params: { page, limit } }),
  getOrganisation: (id: string) => api.get(`/admin/organisations/${id}`),
  updateOrganisation: (id: string, data: any) =>
    api.patch(`/admin/organisations/${id}`, data),
  deleteOrganisation: (id: string) => api.delete(`/admin/organisations/${id}`),
  updateOrgMemberRole: (orgId: string, memberId: string, role: string) =>
    api.patch(`/admin/organisations/${orgId}/members/${memberId}/role`, { role }),
  removeOrgMember: (orgId: string, memberId: string) =>
    api.delete(`/admin/organisations/${orgId}/members/${memberId}`),
  getLogs: () => api.get('/admin/logs'),
  getPipeline: () => api.get('/admin/pipeline'),
};

// --- 14. REPORTS ---
export const reportsService = {
  getDecisionBrief: (projectId: string) =>
    api.get(`/reports/project/${projectId}/decision-brief`),
  openReportHtml: async (projectId: string, axisId?: string) => {
    const res = await api.get(`/reports/project/${projectId}/html`, {
      params: axisId ? { axisId } : undefined,
      responseType: 'blob',
    });
    const blob = new Blob([res.data], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  },
  downloadReport: async (projectId: string, axisId?: string) => {
    const res = await api.get(`/reports/project/${projectId}/download`, {
      params: axisId ? { axisId } : undefined,
      responseType: 'blob',
    });
    const blob = new Blob([res.data], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rapport-veille-${projectId}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  downloadPdf: async (projectId: string, axisId?: string) => {
    const res = await api.get(`/reports/project/${projectId}/pdf`, {
      params: axisId ? { axisId } : undefined,
      responseType: 'blob',
    });
    const blob = new Blob([res.data], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rapport-veille-${projectId}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  listSnapshots: (projectId: string) =>
    api.get(`/reports/project/${projectId}/snapshots`),
  createSnapshot: (
    projectId: string,
    data: { title?: string; report_type?: string; axis_id?: string } = {},
  ) => api.post(`/reports/project/${projectId}/snapshots`, data),
  openSnapshotHtml: async (projectId: string, reportId: string) => {
    const res = await api.get(
      `/reports/project/${projectId}/snapshots/${reportId}/html`,
      { responseType: 'blob' },
    );
    const blob = new Blob([res.data], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  },
  validateSnapshot: (projectId: string, reportId: string, status: string) =>
    api.patch(`/reports/project/${projectId}/snapshots/${reportId}/status`, {
      status,
    }),
};

// --- 15. DECISION (Risques 5×5, Recommandations, Plans d'action) ---
export const decisionService = {
  getPipelineStatus: (projectId: string) =>
    api.get(`/projects/${projectId}/pipeline-status`),
  getValidationHistory: (projectId: string, limit = 100) =>
    api.get(`/projects/${projectId}/validation/history`, { params: { limit } }),
  getRiskMatrix: (projectId: string) =>
    api.get(`/projects/${projectId}/risks/matrix`),
  getAHP: (projectId: string) => api.get(`/projects/${projectId}/ahp`),
  saveAHP: (projectId: string, weights: Record<string, number>) => api.put(`/projects/${projectId}/ahp`, { weights }),
  saveAMDEC: (projectId: string, riskId: string, scores: { severity: number; occurrence: number; detection: number }) =>
    api.patch(`/projects/${projectId}/risks/${riskId}/amdec`, scores),
  getDecisionTree: (projectId: string, recommendationId: string) => api.get(`/projects/${projectId}/recommendations/${recommendationId}/decision-tree`),
  saveDecisionTree: (projectId: string, recommendationId: string, options: unknown[]) => api.put(`/projects/${projectId}/recommendations/${recommendationId}/decision-tree`, { options }),
  getPreMortem: (projectId: string, planId: string) => api.get(`/projects/${projectId}/action-plans/${planId}/pre-mortem`),
  getPreMortemCheck: (projectId: string, planId: string) => api.get(`/projects/${projectId}/action-plans/${planId}/pre-mortem/check`),
  generateFailureModes: (projectId: string, planId: string) => api.put(`/projects/${projectId}/action-plans/${planId}/pre-mortem/generate`),
  savePreMortem: (projectId: string, planId: string, body: Record<string, unknown>) => api.put(`/projects/${projectId}/action-plans/${planId}/pre-mortem`, body),
  getStrategicMap: (projectId: string) => api.get(`/projects/${projectId}/strategic-map`),
  classifyStrategicMap: (projectId: string) => api.post(`/projects/${projectId}/strategic-map/classify`),
  getTriangulation: (projectId: string) => api.get(`/projects/${projectId}/triangulation`),
  detectTriangulation: (projectId: string) => api.post(`/projects/${projectId}/triangulation/detect`),
  reviewContradiction: (projectId: string, id: string, status: 'CONFIRMED' | 'DISMISSED') =>
    api.patch(`/projects/${projectId}/triangulation/${id}`, { status }),
  updateRiskThresholds: (
    projectId: string,
    data: { lowMax: number; moderateMax: number; highMax: number },
  ) => api.patch(`/projects/${projectId}/risks/thresholds`, data),
  listRisks: (
    projectId: string,
    params: { level?: string; validation_status?: string } = {},
  ) => api.get(`/projects/${projectId}/risks`, { params }),
  getRiskDetail: (projectId: string, riskId: string) =>
    api.get(`/projects/${projectId}/risks/${riskId}`),
  createRisk: (projectId: string, data: Record<string, unknown>) =>
    api.post(`/projects/${projectId}/risks`, data),
  updateRisk: (projectId: string, riskId: string, data: Record<string, unknown>) =>
    api.patch(`/projects/${projectId}/risks/${riskId}`, data),
  validateRisk: (
    projectId: string,
    riskId: string,
    status: string,
    comment?: string,
  ) =>
    api.patch(`/projects/${projectId}/risks/${riskId}/validation`, {
      status,
      comment,
    }),
  deleteRisk: (projectId: string, riskId: string) =>
    api.delete(`/projects/${projectId}/risks/${riskId}`),

  listRecommendations: (projectId: string, status?: string) =>
    api.get(`/projects/${projectId}/recommendations`, {
      params: status ? { status } : undefined,
    }),
  createRecommendation: (projectId: string, data: Record<string, unknown>) =>
    api.post(`/projects/${projectId}/recommendations`, data),
  updateRecommendationStatus: (
    projectId: string,
    recId: string,
    status: string,
    comment?: string,
  ) =>
    api.patch(`/projects/${projectId}/recommendations/${recId}/status`, {
      status,
      comment,
    }),
  deleteRecommendation: (projectId: string, recId: string) =>
    api.delete(`/projects/${projectId}/recommendations/${recId}`),

  listActionPlans: (projectId: string) =>
    api.get(`/projects/${projectId}/action-plans`),
  createActionPlan: (
    projectId: string,
    data: { title: string; description?: string },
  ) => api.post(`/projects/${projectId}/action-plans`, data),
  addActionItem: (
    projectId: string,
    planId: string,
    data: Record<string, unknown>,
  ) => api.post(`/projects/${projectId}/action-plans/${planId}/items`, data),
  updateActionItem: (
    projectId: string,
    itemId: string,
    data: Record<string, unknown>,
  ) => api.patch(`/projects/${projectId}/action-items/${itemId}`, data),
  deleteActionItem: (projectId: string, itemId: string) =>
    api.delete(`/projects/${projectId}/action-items/${itemId}`),
};

// --- 15a. STAKEHOLDERS ---
export const stakeholdersService = {
  list: (projectId: string) => api.get(`/projects/${projectId}/stakeholders`),
  add: (projectId: string, data: { user_id: string; role: string }) =>
    api.post(`/projects/${projectId}/stakeholders`, data),
  remove: (projectId: string, stakeholderId: string) =>
    api.delete(`/projects/${projectId}/stakeholders/${stakeholderId}`),
};

// --- 15b. INSIGHT ENGINE ---
export const insightService = {
  generate: (projectId: string) => api.post(`/insight-engine/generate/${projectId}`),
  getInsights: (projectId: string, type?: string, limit = 50) =>
    api.get(`/insight-engine/insights/${projectId}`, { params: { type, limit } }),
  getInsightStats: (projectId: string) =>
    api.get(`/insight-engine/insights/${projectId}/stats`),
  markInsightRead: (id: string) => api.patch(`/insight-engine/insights/${id}/read`),
  dismissInsight: (id: string) => api.patch(`/insight-engine/insights/${id}/dismiss`),
  detectTrends: (projectId: string) => api.post(`/insight-engine/trends/detect/${projectId}`),
  getTrendHistory: (projectId: string, days = 90) =>
    api.get(`/insight-engine/trends/${projectId}`, { params: { days } }),
  getTrendStatistics: (projectId: string, entityName: string, entityType?: 'TOPIC' | 'ENTITY', days = 180) =>
    api.get(`/insight-engine/trends/${projectId}/statistics`, { params: { entityName, entityType, days } }),
  detectWeakSignals: (projectId: string) => api.post(`/insight-engine/weak-signals/detect/${projectId}`),
  getWeakSignals: (projectId: string) => api.get(`/insight-engine/weak-signals/${projectId}`),
  getWeakSignalProvenance: (projectId: string, signalId: string) =>
    api.get(`/insight-engine/weak-signals/${projectId}/${signalId}/provenance`),
  getQualificationAiOpinion: (projectId: string, qualificationId: string) =>
    api.get(`/projects/${projectId}/qualifications/${qualificationId}/ai-opinion`),
  askQualificationAiOpinion: (projectId: string, qualificationId: string) =>
    api.post(`/projects/${projectId}/qualifications/${qualificationId}/ai-opinion`),
  getGuidedAnalysis: (projectId: string) => api.get(`/projects/${projectId}/guided-analysis`),
  updateBayesian: (projectId: string, hypothesisId: string) => api.post(`/projects/${projectId}/guided-analysis/hypotheses/${hypothesisId}/bayesian-update`),
  getBayesianHistory: (projectId: string, hypothesisId: string) => api.get(`/projects/${projectId}/guided-analysis/hypotheses/${hypothesisId}/bayesian-history`),
  analyzeHypothesis: (projectId: string, hypothesisId: string) =>
    api.post(`/projects/${projectId}/guided-analysis/hypotheses/${hypothesisId}`, {}, { timeout: 320000 }),
  decideProposal: (projectId: string, insightId: string, accept: boolean) =>
    api.post(`/projects/${projectId}/guided-analysis/proposals/${insightId}`, { accept }),
  getCraapSummary: (projectId: string) => api.get(`/insight-engine/craap-summary/${projectId}`),
  getAnalysisMethods: (projectId: string) => api.get(`/insight-engine/methods/${projectId}`),
  getWeakSignalMatrix: (projectId: string) =>
    api.get(`/insight-engine/weak-signals/${projectId}/matrix`),
  detectAnomalies: (projectId: string) => api.post(`/insight-engine/anomalies/detect/${projectId}`),
  // Persistance stratégique (Insight → Evidence → HypothesisEvaluation)
  generateStrategic: (projectId: string) =>
    api.post(`/insight-engine/strategic/generate/${projectId}`),
  getStrategicStats: (projectId: string) =>
    api.get(`/insight-engine/strategic/${projectId}/stats`),
  getStrategicSummary: (projectId: string) =>
    api.get(`/insight-engine/strategic/${projectId}/stats`),
  getStrategicInsights: (
    projectId: string,
    params: { category?: string; status?: string; page?: number; limit?: number } = {},
  ) => api.get(`/insight-engine/strategic/${projectId}`, { params }),
  getStrategicInsight: (projectId: string, insightId: string) =>
    api.get(`/insight-engine/strategic/${projectId}/${insightId}`),
  updateStrategicStatus: (
    projectId: string,
    insightId: string,
    data:
      | { status: 'PROPOSED' | 'VALIDATED' | 'REJECTED'; note?: string }
      | 'PROPOSED'
      | 'VALIDATED'
      | 'REJECTED',
  ) =>
    api.patch(
      `/insight-engine/strategic/${projectId}/${insightId}/status`,
      typeof data === 'string' ? { status: data } : data,
    ),
  // Analyse multidocumentaire et questions de veille sourcées
  getCrossDocumentAnalysis: (projectId: string) =>
    api.get(`/insight-engine/cross-document/${projectId}`),
  // Lot 6 : cadres méthodologiques PESTEL/Porter/SWOT/… (lecture seule)
  getMethodFrameworks: (projectId: string) =>
    api.get(`/insight-engine/methods/${projectId}/frameworks`),
  // Lot 7 : graphe de preuves déterministe (lecture seule)
  getEvidenceGraph: (projectId: string, limit = 12) =>
    api.get(`/insight-engine/evidence-graph/${projectId}`, { params: { limit } }),
  answerWatchQuestion: (
    projectId: string,
    data: {
      question: string;
      hypothesis_id?: string;
      collection_plan_id?: string;
      use_llm?: boolean;
    },
  ) => api.post(`/insight-engine/questions/${projectId}/answer`, data),
  listWatchQuestions: (projectId: string, limit = 30) =>
    api.get(`/insight-engine/questions/${projectId}`, { params: { limit } }),
};

// --- 16. FOLDERS ---
export const foldersService = {
  getAll: () => api.get('/folders'),
  create: (data: any) => api.post('/folders', data),
  delete: (id: string) => api.delete(`/folders/${id}`),
};

// --- 17. AI COPILOT ---
export const aiCopilotService = {
  suggest: (prompt: string, projectId?: string) =>
    api.post('/ai-copilot/suggest', { prompt, ...(projectId ? { projectId } : {}) }),
  refine: (data: { hypotheses: string[]; questions: string[] }) =>
    api.post('/ai-copilot/refine', data),
  project: (data: {
    mode: string;
    description?: string;
    project?: any;
    projectId?: string;
    instruction?: string;
  }) => api.post('/ai-copilot/project', data),
};

// --- 18. FILTRAGE AVANCÉ & SIMULATION DE COLLECTE (PHASE 1) ---
export const collectionFilterService = {
  getRules: (planId: string) => api.get(`/collection-plans/${planId}/filter-rules`),
  saveRules: (planId: string, rules: Record<string, any>) =>
    api.patch(`/collection-plans/${planId}/filter-rules`, { rules }),
  simulate: (planId: string, rules?: Record<string, any>, limit = 200) =>
    api.post(`/collection-plans/${planId}/filter-rules/simulate`, { rules, limit }),
  getVersions: (planId: string) => api.get(`/collection-plans/${planId}/filter-rules/versions`),
  compare: (
    planId: string,
    beforeRules?: Record<string, any>,
    afterRules?: Record<string, any>,
    limit = 200,
  ) => api.post(`/collection-plans/${planId}/filter-rules/compare`, { beforeRules, afterRules, limit }),
  getHistory: (planId: string) => api.get(`/collection-plans/${planId}/filter-history`),
  getExternalSourcesCatalog: () => api.get('/collection-engine/external-sources/catalog'),
};

// --- 19. CLASSIFICATION STRATÉGIQUE, DÉDUPLICATION & CORPUS (PHASE 2) ---
export const classificationService = {
  classifyProject: (projectId: string) => api.post(`/projects/${projectId}/classify`),
  getOptions: (projectId: string) => api.get(`/projects/${projectId}/classification-options`),
  getItemClassification: (projectId: string, itemId: string) =>
    api.get(`/projects/${projectId}/processed-items/${itemId}/classification`),
  updateItemClassification: (projectId: string, itemId: string, body: Record<string, any>) =>
    api.patch(`/projects/${projectId}/processed-items/${itemId}/classification`, body),
  getDeduplicationReport: (projectId: string) =>
    api.get(`/projects/${projectId}/deduplication-report`),
  getQualifiedCorpus: (
    projectId: string,
    params: {
      decision?: string;
      nature?: string;
      classification_status?: string;
      language?: string;
      search?: string;
      axis_id?: string;
      hypothesis_id?: string;
      question_id?: string;
      date_from?: string;
      date_to?: string;
      page?: number;
      limit?: number;
    } = {},
  ) => api.get(`/projects/${projectId}/corpus`, { params }),
};
