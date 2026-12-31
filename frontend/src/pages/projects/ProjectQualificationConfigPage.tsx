import { useEffect, useMemo, useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Layout from "../../components/layout/Layout";
import {
  formatApiError,
  getApiErrorStatus,
  projectConfigService,
  qualificationService,
} from "../../services/api";
import type { CompetitorInput, KeywordInput } from "../../services/api";

type KeywordGroup = "REQUIRED" | "CONTEXT" | "EXCLUDED";
type MatchMode = "CONTAINS" | "WORD" | "EXACT";
type CompetitorType = "DIRECT" | "INDIRECT";

interface KeywordRow {
  id: string;
  phrase: string;
  normalized_phrase: string;
  group: KeywordGroup;
  weight: number;
  language: string;
  aliases: string[];
  match_mode: MatchMode;
  source: string;
  is_active: boolean;
}

interface CompetitorRow {
  id: string;
  name: string;
  normalized_name: string;
  aliases: string[];
  type: CompetitorType;
  website: string | null;
  is_active: boolean;
}

interface ConfigSummary {
  project_id: string;
  config_version: number;
  config_hash: string;
  engine_version: number;
  auto_exclude: boolean;
  keywords: {
    total: number;
    active: number;
    inactive: number;
    by_group: Record<KeywordGroup, number>;
    active_by_group: Record<KeywordGroup, number>;
  };
  competitors: { total: number; active: number; inactive: number };
  perimeters: { total: number; active: number; inactive: number };
}

interface RunResult {
  scanned: number;
  selected: number;
  created: number;
  unchanged: number;
  failed: number;
}

interface QualificationSettings {
  project_id: string;
  config_version: number;
  config_hash: string;
  autoExclude: boolean;
  gateCollection: boolean;
  keepPolicy: string;
  strongSignalCompetitor: boolean;
  allowIndirectGeoKeep: boolean;
  accentInsensitive: boolean;
  weights: { keyword: number; geo: number; competitor: number };
  thresholds: { diagnosticRelevance: number };
  geoReferenceTerms: string[];
}

interface QcvSettings {
  project_id: string;
  minIndependent: number;
  allowSingleOfficial: boolean;
  officialMinGrade: "A" | "B";
  minRelevance: number;
  minExploitable: number;
  thresholds: {
    supported: number;
    partiallySupported: number;
    contradicted: number;
  };
}

const GROUPS: Array<{
  value: KeywordGroup;
  label: string;
  tone: string;
  help: string;
}> = [
  {
    value: "REQUIRED",
    label: "Requis",
    tone: "#34d399",
    help: "Sans au moins un mot-clé requis présent, un document ne peut pas être KEEP (politique REQUIRED_GATE).",
  },
  {
    value: "CONTEXT",
    label: "Contexte",
    tone: "#C8AAFF",
    help: "Signaux utiles mais insuffisants seuls : un document avec du CONTEXT uniquement reste REVIEW.",
  },
  {
    value: "EXCLUDED",
    label: "Exclu",
    tone: "#f87171",
    help: "Déclenche l'auto-exclusion, uniquement si elle est activée dans la configuration du projet.",
  },
];

const MATCH_MODES: Array<{ value: MatchMode; label: string }> = [
  { value: "WORD", label: "Mot entier" },
  { value: "CONTAINS", label: "Contient" },
  { value: "EXACT", label: "Exact" },
];

const cardStyle: CSSProperties = {
  background: "var(--va-surface)",
  border: "1px solid var(--va-border)",
  borderRadius: "1rem",
};

const fieldStyle: CSSProperties = {
  background: "var(--va-surface-sunken)",
  color: "var(--va-text)",
  border: "1px solid var(--va-border)",
};

/**
 * Les erreurs 4xx (403 en particulier) ne disparaissent pas avec un nouveau
 * essai : les relancer uniquement allonge l'état de chargement de la page.
 */
function shouldRetryLoad(failureCount: number, error: unknown): boolean {
  const status = getApiErrorStatus(error);
  if (status !== undefined && status >= 400 && status < 500) return false;
  return failureCount < 3;
}

function splitAliases(value: string): string[] {
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export default function ProjectQualificationConfigPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const queryClient = useQueryClient();

  const [notification, setNotification] = useState<{
    type: "success" | "error";
    msg: string;
  } | null>(null);
  const [runResult, setRunResult] = useState<RunResult | null>(null);

  const [keywordForm, setKeywordForm] = useState({
    phrase: "",
    group: "REQUIRED" as KeywordGroup,
    weight: "1",
    language: "und",
    match_mode: "WORD" as MatchMode,
    aliases: "",
  });
  const [editingKeywordId, setEditingKeywordId] = useState<string | null>(null);

  const [competitorForm, setCompetitorForm] = useState({
    name: "",
    type: "DIRECT" as CompetitorType,
    website: "",
    aliases: "",
  });
  const [editingCompetitorId, setEditingCompetitorId] = useState<string | null>(
    null,
  );

  const [qualForm, setQualForm] = useState({
    autoExclude: false,
    gateCollection: false,
    strongSignalCompetitor: false,
    allowIndirectGeoKeep: false,
    accentInsensitive: true,
    weightKeyword: "0.5",
    weightGeo: "0.2",
    weightCompetitor: "0.3",
    diagnosticRelevance: "0.35",
    geoReferenceTerms: "",
  });
  const [qcvForm, setQcvForm] = useState({
    minIndependent: "3",
    allowSingleOfficial: true,
    officialMinGrade: "A" as "A" | "B",
    minRelevance: "0.5",
    minExploitable: "1",
    supported: "0.4",
    partiallySupported: "0.1",
    contradicted: "-0.4",
  });

  const notify = (type: "success" | "error", msg: string) => {
    setNotification({ type, msg });
    window.setTimeout(() => setNotification(null), 7000);
  };

  const summaryQuery = useQuery<ConfigSummary>({
    queryKey: ["project-config", projectId, "summary"],
    queryFn: () =>
      projectConfigService.getSummary(projectId!).then((r) => r.data),
    enabled: !!projectId,
    retry: shouldRetryLoad,
  });

  const keywordsQuery = useQuery<KeywordRow[]>({
    queryKey: ["project-config", projectId, "keywords"],
    queryFn: () =>
      projectConfigService.listKeywords(projectId!).then((r) => r.data),
    enabled: !!projectId,
    retry: shouldRetryLoad,
  });

  const competitorsQuery = useQuery<CompetitorRow[]>({
    queryKey: ["project-config", projectId, "competitors"],
    queryFn: () =>
      projectConfigService.listCompetitors(projectId!).then((r) => r.data),
    enabled: !!projectId,
    retry: shouldRetryLoad,
  });

  const qualSettingsQuery = useQuery<QualificationSettings>({
    queryKey: ["project-config", projectId, "settings"],
    queryFn: () => projectConfigService.getSettings(projectId!).then((r) => r.data),
    enabled: !!projectId,
    retry: shouldRetryLoad,
  });

  const qcvSettingsQuery = useQuery<QcvSettings>({
    queryKey: ["project-config", projectId, "qcv"],
    queryFn: () => projectConfigService.getQcvSettings(projectId!).then((r) => r.data),
    enabled: !!projectId,
    retry: shouldRetryLoad,
  });

  useEffect(() => {
    const s = qualSettingsQuery.data;
    if (!s) return;
    setQualForm({
      autoExclude: s.autoExclude,
      gateCollection: s.gateCollection,
      strongSignalCompetitor: s.strongSignalCompetitor,
      allowIndirectGeoKeep: s.allowIndirectGeoKeep,
      accentInsensitive: s.accentInsensitive,
      weightKeyword: String(s.weights.keyword),
      weightGeo: String(s.weights.geo),
      weightCompetitor: String(s.weights.competitor),
      diagnosticRelevance: String(s.thresholds.diagnosticRelevance),
      geoReferenceTerms: s.geoReferenceTerms.join(", "),
    });
  }, [qualSettingsQuery.data]);

  useEffect(() => {
    const q = qcvSettingsQuery.data;
    if (!q) return;
    setQcvForm({
      minIndependent: String(q.minIndependent),
      allowSingleOfficial: q.allowSingleOfficial,
      officialMinGrade: q.officialMinGrade,
      minRelevance: String(q.minRelevance),
      minExploitable: String(q.minExploitable),
      supported: String(q.thresholds.supported),
      partiallySupported: String(q.thresholds.partiallySupported),
      contradicted: String(q.thresholds.contradicted),
    });
  }, [qcvSettingsQuery.data]);

  const keywords = useMemo(() => keywordsQuery.data ?? [], [keywordsQuery.data]);
  const competitors = useMemo(
    () => competitorsQuery.data ?? [],
    [competitorsQuery.data],
  );

  const keywordsByGroup = useMemo(() => {
    const map: Record<KeywordGroup, KeywordRow[]> = {
      REQUIRED: [],
      CONTEXT: [],
      EXCLUDED: [],
    };
    for (const keyword of keywords) {
      map[keyword.group]?.push(keyword);
    }
    return map;
  }, [keywords]);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["project-config", projectId] });
    queryClient.invalidateQueries({ queryKey: ["qualification"] });
  };

  const resetKeywordForm = () => {
    setKeywordForm({
      phrase: "",
      group: "REQUIRED",
      weight: "1",
      language: "und",
      match_mode: "WORD",
      aliases: "",
    });
    setEditingKeywordId(null);
  };

  const resetCompetitorForm = () => {
    setCompetitorForm({
      name: "",
      type: "DIRECT",
      website: "",
      aliases: "",
    });
    setEditingCompetitorId(null);
  };

  const keywordSave = useMutation({
    mutationFn: async (input: { id: string | null; payload: KeywordInput }) => {
      const response = input.id
        ? await projectConfigService.updateKeyword(projectId!, input.id, input.payload)
        : await projectConfigService.createKeyword(projectId!, input.payload);
      return response.data;
    },
    onSuccess: (response, input) => {
      invalidate();
      resetKeywordForm();
      notify(
        "success",
        `Mot-clé ${input.id ? "mis à jour" : "ajouté"} — configuration v${response.config_version}. Relancez la qualification pour appliquer aux documents existants.`,
      );
    },
    onError: (error) =>
      notify(
        "error",
        formatApiError(error, "Impossible d'enregistrer le mot-clé."),
      ),
  });

  const keywordToggle = useMutation({
    mutationFn: (row: KeywordRow) =>
      projectConfigService.updateKeyword(projectId!, row.id, {
        is_active: !row.is_active,
      }),
    onSuccess: (response, row) => {
      invalidate();
      notify(
        "success",
        `Mot-clé « ${row.phrase} » ${row.is_active ? "désactivé" : "réactivé"} — configuration v${response.data.config_version}.`,
      );
    },
    onError: (error) =>
      notify(
        "error",
        formatApiError(error, "Impossible de changer l'état du mot-clé."),
      ),
  });

  const keywordDelete = useMutation({
    mutationFn: (row: KeywordRow) =>
      projectConfigService.deleteKeyword(projectId!, row.id),
    onSuccess: (response, row) => {
      invalidate();
      if (editingKeywordId === row.id) resetKeywordForm();
      notify(
        "success",
        `Mot-clé « ${row.phrase} » supprimé — configuration v${response.data.config_version}.`,
      );
    },
    onError: (error) =>
      notify("error", formatApiError(error, "Impossible de supprimer le mot-clé.")),
  });

  const competitorSave = useMutation({
    mutationFn: async (input: { id: string | null; payload: CompetitorInput }) => {
      const response = input.id
        ? await projectConfigService.updateCompetitor(
            projectId!,
            input.id,
            input.payload,
          )
        : await projectConfigService.createCompetitor(projectId!, input.payload);
      return response.data;
    },
    onSuccess: (response, input) => {
      invalidate();
      resetCompetitorForm();
      notify(
        "success",
        `Concurrent ${input.id ? "mis à jour" : "ajouté"} — configuration v${response.config_version}.`,
      );
    },
    onError: (error) =>
      notify(
        "error",
        formatApiError(error, "Impossible d'enregistrer le concurrent."),
      ),
  });

  const competitorToggle = useMutation({
    mutationFn: (row: CompetitorRow) =>
      projectConfigService.updateCompetitor(projectId!, row.id, {
        is_active: !row.is_active,
      }),
    onSuccess: (response, row) => {
      invalidate();
      notify(
        "success",
        `Concurrent « ${row.name} » ${row.is_active ? "désactivé" : "réactivé"} — configuration v${response.data.config_version}.`,
      );
    },
    onError: (error) =>
      notify(
        "error",
        formatApiError(error, "Impossible de changer l'état du concurrent."),
      ),
  });

  const competitorDelete = useMutation({
    mutationFn: (row: CompetitorRow) =>
      projectConfigService.deleteCompetitor(projectId!, row.id),
    onSuccess: (response, row) => {
      invalidate();
      if (editingCompetitorId === row.id) resetCompetitorForm();
      notify(
        "success",
        `Concurrent « ${row.name} » supprimé — configuration v${response.data.config_version}.`,
      );
    },
    onError: (error) =>
      notify(
        "error",
        formatApiError(error, "Impossible de supprimer le concurrent."),
      ),
  });

  const qualSettingsSave = useMutation({
    mutationFn: () =>
      projectConfigService.updateSettings(projectId!, {
        autoExclude: qualForm.autoExclude,
        gateCollection: qualForm.gateCollection,
        keepPolicy: "REQUIRED_GATE",
        strongSignalCompetitor: qualForm.strongSignalCompetitor,
        allowIndirectGeoKeep: qualForm.allowIndirectGeoKeep,
        accentInsensitive: qualForm.accentInsensitive,
        weights: {
          keyword: Number(qualForm.weightKeyword),
          geo: Number(qualForm.weightGeo),
          competitor: Number(qualForm.weightCompetitor),
        },
        thresholds: {
          diagnosticRelevance: Number(qualForm.diagnosticRelevance),
        },
        geoReferenceTerms: qualForm.geoReferenceTerms
          .split(/[\n,]+/)
          .map((entry) => entry.trim())
          .filter(Boolean),
      }),
    onSuccess: (response) => {
      invalidate();
      notify(
        "success",
        `Paramètres de qualification enregistrés — configuration v${response.data.config_version}.`,
      );
    },
    onError: (error) =>
      notify(
        "error",
        formatApiError(
          error,
          "Impossible d'enregistrer les paramètres de qualification.",
        ),
      ),
  });

  const qcvSettingsSave = useMutation({
    mutationFn: () =>
      projectConfigService.updateQcvSettings(projectId!, {
        minIndependent: Number(qcvForm.minIndependent),
        allowSingleOfficial: qcvForm.allowSingleOfficial,
        officialMinGrade: qcvForm.officialMinGrade,
        minRelevance: Number(qcvForm.minRelevance),
        minExploitable: Number(qcvForm.minExploitable),
        thresholds: {
          supported: Number(qcvForm.supported),
          partiallySupported: Number(qcvForm.partiallySupported),
          contradicted: Number(qcvForm.contradicted),
        },
      }),
    onSuccess: () => {
      invalidate();
      notify(
        "success",
        "Paramètres QCV enregistrés. Ils s'appliquent aux prochaines évaluations.",
      );
    },
    onError: (error) =>
      notify(
        "error",
        formatApiError(error, "Impossible d'enregistrer la configuration QCV."),
      ),
  });

  const runMutation = useMutation({
    mutationFn: () =>
      qualificationService.run(projectId!, { onlyStale: true, limit: 100 }),
    onSuccess: (response) => {
      setRunResult(response.data as RunResult);
      invalidate();
      notify(
        "success",
        `Re-qualification terminée : ${response.data.created} décision(s) créée(s), ${response.data.unchanged} inchangée(s).`,
      );
    },
    onError: (error) =>
      notify(
        "error",
        formatApiError(
          error,
          "Impossible de relancer la qualification (droits d'écriture requis).",
        ),
      ),
  });

  const submitKeyword = (event: FormEvent) => {
    event.preventDefault();
    if (!keywordForm.phrase.trim()) return;

    keywordSave.mutate({
      id: editingKeywordId,
      payload: {
        phrase: keywordForm.phrase.trim(),
        group: keywordForm.group,
        weight: Number(keywordForm.weight),
        language: keywordForm.language.trim() || "und",
        match_mode: keywordForm.match_mode,
        aliases: splitAliases(keywordForm.aliases),
      },
    });
  };

  const submitCompetitor = (event: FormEvent) => {
    event.preventDefault();
    if (!competitorForm.name.trim()) return;

    competitorSave.mutate({
      id: editingCompetitorId,
      payload: {
        name: competitorForm.name.trim(),
        type: competitorForm.type,
        website: competitorForm.website.trim() || null,
        aliases: splitAliases(competitorForm.aliases),
      },
    });
  };

  const startKeywordEdit = (row: KeywordRow) => {
    setEditingKeywordId(row.id);
    setKeywordForm({
      phrase: row.phrase,
      group: row.group,
      weight: String(row.weight),
      language: row.language,
      match_mode: row.match_mode,
      aliases: row.aliases.join(", "),
    });
    document
      .getElementById("keyword-editor")
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const startCompetitorEdit = (row: CompetitorRow) => {
    setEditingCompetitorId(row.id);
    setCompetitorForm({
      name: row.name,
      type: row.type,
      website: row.website ?? "",
      aliases: row.aliases.join(", "),
    });
    document
      .getElementById("competitor-editor")
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const summary = summaryQuery.data;
  const loading =
    summaryQuery.isLoading ||
    keywordsQuery.isLoading ||
    competitorsQuery.isLoading ||
    qualSettingsQuery.isLoading ||
    qcvSettingsQuery.isLoading;

  // Les cinq lectures doivent remonter leurs erreurs : un 403 sur les seuls
  // paramètres ne doit pas laisser la page en chargement apparent infini.
  const loadError =
    qualSettingsQuery.error ??
    qcvSettingsQuery.error ??
    summaryQuery.error ??
    keywordsQuery.error ??
    competitorsQuery.error;
  const loadErrorStatus = getApiErrorStatus(loadError);
  const loadErrorMessage = loadError
    ? loadErrorStatus === 403
      ? "Accès refusé : vous n'avez pas accès à ce projet."
      : loadErrorStatus === 404
        ? "Projet introuvable ou supprimé."
        : formatApiError(loadError, "Impossible de charger la configuration.")
    : null;

  const refetchAll = () => {
    void summaryQuery.refetch();
    void keywordsQuery.refetch();
    void competitorsQuery.refetch();
    void qualSettingsQuery.refetch();
    void qcvSettingsQuery.refetch();
  };

  const actionButton: CSSProperties = {
    background: "var(--va-surface-sunken)",
    color: "var(--va-text-secondary)",
    border: "1px solid var(--va-border)",
  };

  return (
    <Layout>
      <div className="p-4 sm:p-8 max-w-6xl mx-auto">
        {notification && (
          <div
            className="mb-4 px-4 py-3 rounded-xl text-sm font-medium"
            style={
              notification.type === "success"
                ? {
                    background: "rgba(16,185,129,0.1)",
                    color: "var(--va-success)",
                    border: "1px solid rgba(16,185,129,0.2)",
                  }
                : {
                    background: "rgba(239,68,68,0.1)",
                    color: "var(--va-danger)",
                    border: "1px solid rgba(239,68,68,0.2)",
                  }
            }
          >
            {notification.msg}
          </div>
        )}

        <div
          className="flex items-center gap-2 mb-6 text-xs"
          style={{ color: "var(--va-text-muted)" }}
        >
          <Link to="/projects" className="hover:text-white transition">
            Projets
          </Link>
          <span>/</span>
          <Link
            to={`/projects/${projectId}`}
            className="hover:text-white transition"
          >
            Projet
          </Link>
          <span>/</span>
          <span style={{ color: "var(--va-text)" }}>Configuration de qualification</span>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl font-bold text-white">
              Configuration de qualification
            </h1>
            <p className="text-sm mt-1 max-w-2xl" style={{ color: "var(--va-text-muted)" }}>
              Mots-clés et concurrents qui alimentent les décisions KEEP / REVIEW /
              EXCLUDE. Toute modification change le hash de configuration : les
              décisions existantes deviennent obsolètes jusqu'à une relance.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              to={`/projects/${projectId}/qualifications`}
              className="text-xs font-semibold px-3 py-2 rounded-xl"
              style={actionButton}
            >
              ← Décisions
            </Link>
            <Link
              to={`/projects/${projectId}/noise`}
              className="text-xs font-semibold px-3 py-2 rounded-xl"
              style={actionButton}
            >
              Mesure du bruit
            </Link>
            <button
              onClick={() => runMutation.mutate()}
              disabled={runMutation.isPending}
              className="text-xs font-semibold px-4 py-2 rounded-xl"
              style={{
                background: runMutation.isPending
                  ? "#D6CBFA"
                  : "var(--gradient-soft)",
                color: runMutation.isPending ? "var(--va-text-muted)" : "white",
              }}
            >
              {runMutation.isPending
                ? "Re-qualification…"
                : "Relancer la qualification"}
            </button>
          </div>
        </div>

        {runResult && (
          <div
            className="mb-6 px-4 py-3 rounded-xl text-xs flex flex-wrap gap-x-5 gap-y-1"
            style={{
              background: "rgba(20,184,166,0.08)",
              border: "1px solid rgba(20,184,166,0.2)",
              color: "#0F766E",
            }}
          >
            <span>
              Documents scannés : <strong>{runResult.scanned}</strong>
            </span>
            <span>
              Sélectionnés (obsolètes) : <strong>{runResult.selected}</strong>
            </span>
            <span>
              Décisions créées : <strong>{runResult.created}</strong>
            </span>
            <span>
              Inchangées : <strong>{runResult.unchanged}</strong>
            </span>
            <span
              style={{ color: runResult.failed > 0 ? "var(--va-danger)" : "#0F766E" }}
            >
              Échecs : <strong>{runResult.failed}</strong>
            </span>
          </div>
        )}

        {loadError ? (
          <div role="alert" className="py-20 text-center">
            <p className="text-sm font-medium" style={{ color: "var(--va-danger)" }}>
              {loadErrorMessage}
            </p>
            <button
              onClick={refetchAll}
              className="mt-3 text-xs font-semibold px-4 py-2 rounded-xl"
              style={actionButton}
            >
              Réessayer
            </button>
          </div>
        ) : loading ? (
          <div className="py-20 text-center text-sm" style={{ color: "var(--va-text-muted)" }}>
            Chargement de la configuration…
          </div>
        ) : (
          <>
            {/* Résumé */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
              <div className="rounded-2xl p-4" style={cardStyle}>
                <p className="text-[11px] uppercase tracking-wide" style={{ color: "var(--va-text-muted)" }}>
                  Version de configuration
                </p>
                <p className="text-xl font-bold text-white mt-1">
                  v{summary?.config_version ?? "?"}
                </p>
                <p
                  className="text-[11px] mt-1 font-mono truncate"
                  title={summary?.config_hash}
                  style={{ color: "var(--va-text-muted)" }}
                >
                  hash {summary?.config_hash?.slice(0, 12) ?? "—"}…
                </p>
              </div>
              <div className="rounded-2xl p-4" style={cardStyle}>
                <p className="text-[11px] uppercase tracking-wide" style={{ color: "var(--va-text-muted)" }}>
                  Mots-clés actifs
                </p>
                <p className="text-xl font-bold text-white mt-1">
                  {summary?.keywords.active ?? 0}
                  <span className="text-sm font-normal" style={{ color: "var(--va-text-muted)" }}>
                    {" "}
                    / {summary?.keywords.total ?? 0}
                  </span>
                </p>
                <p className="text-[11px] mt-1" style={{ color: "var(--va-text-muted)" }}>
                  R {summary?.keywords.active_by_group.REQUIRED ?? 0} · C{" "}
                  {summary?.keywords.active_by_group.CONTEXT ?? 0} · E{" "}
                  {summary?.keywords.active_by_group.EXCLUDED ?? 0}
                </p>
              </div>
              <div className="rounded-2xl p-4" style={cardStyle}>
                <p className="text-[11px] uppercase tracking-wide" style={{ color: "var(--va-text-muted)" }}>
                  Concurrents actifs
                </p>
                <p className="text-xl font-bold text-white mt-1">
                  {summary?.competitors.active ?? 0}
                  <span className="text-sm font-normal" style={{ color: "var(--va-text-muted)" }}>
                    {" "}
                    / {summary?.competitors.total ?? 0}
                  </span>
                </p>
                <p className="text-[11px] mt-1" style={{ color: "var(--va-text-muted)" }}>
                  Score concurrent du moteur
                </p>
              </div>
              <div className="rounded-2xl p-4" style={cardStyle}>
                <p className="text-[11px] uppercase tracking-wide" style={{ color: "var(--va-text-muted)" }}>
                  Périmètres géographiques
                </p>
                <p className="text-xl font-bold text-white mt-1">
                  {summary?.perimeters.active ?? 0}
                  <span className="text-sm font-normal" style={{ color: "var(--va-text-muted)" }}>
                    {" "}
                    / {summary?.perimeters.total ?? 0}
                  </span>
                </p>
                <p className="text-[11px] mt-1" style={{ color: "var(--va-text-muted)" }}>
                  Auto-exclusion {summary?.auto_exclude ? "activée" : "désactivée"}
                </p>
              </div>
            </div>

            {/* Paramètres de qualification */}
            <div className="mb-6" style={cardStyle}>
              <div
                className="px-5 py-4"
                style={{ borderBottom: "1px solid var(--va-border)" }}
              >
                <h2 className="text-sm font-bold text-white">
                  Paramètres du moteur de qualification
                </h2>
                <p className="text-xs mt-0.5" style={{ color: "var(--va-text-muted)" }}>
                  Règles déterministes appliquées aux décisions KEEP / REVIEW /
                  EXCLUDE. `keepPolicy` reste verrouillé sur REQUIRED_GATE. Une
                  modification n'entraîne pas de re-qualification automatique.
                </p>
              </div>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  qualSettingsSave.mutate();
                }}
                className="px-5 py-4 space-y-4"
              >
                <div className="flex flex-wrap gap-x-6 gap-y-3 text-xs">
                  {([
                    ["autoExclude", "Auto-exclusion"],
                    ["gateCollection", "Gate de collecte"],
                    ["strongSignalCompetitor", "Concurrent signal fort"],
                    ["allowIndirectGeoKeep", "Conserver le hors-périmètre indirect"],
                    ["accentInsensitive", "Insensible aux accents"],
                  ] as const).map(([key, label]) => (
                    <label
                      key={key}
                      className="flex items-center gap-2 cursor-pointer"
                      style={{ color: "var(--va-text)" }}
                    >
                      <input
                        type="checkbox"
                        checked={qualForm[key]}
                        onChange={(event) =>
                          setQualForm((prev) => ({
                            ...prev,
                            [key]: event.target.checked,
                          }))
                        }
                      />
                      {label}
                    </label>
                  ))}
                  <label className="flex items-center gap-2" style={{ color: "var(--va-text-muted)" }}>
                    keepPolicy
                    <input
                      value="REQUIRED_GATE"
                      readOnly
                      className="text-xs px-2 py-1 rounded-lg font-mono"
                      style={{
                        ...fieldStyle,
                        color: "var(--va-text-secondary)",
                        cursor: "not-allowed",
                      }}
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                    <span className="block mb-1">Poids mot-clé (0–1)</span>
                    <input
                      type="number"
                      min={0}
                      max={1}
                      step={0.05}
                      value={qualForm.weightKeyword}
                      onChange={(event) =>
                        setQualForm((prev) => ({
                          ...prev,
                          weightKeyword: event.target.value,
                        }))
                      }
                      className="w-full text-xs px-3 py-2 rounded-xl outline-none"
                      style={fieldStyle}
                    />
                  </label>
                  <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                    <span className="block mb-1">Poids géographie (0–1)</span>
                    <input
                      type="number"
                      min={0}
                      max={1}
                      step={0.05}
                      value={qualForm.weightGeo}
                      onChange={(event) =>
                        setQualForm((prev) => ({
                          ...prev,
                          weightGeo: event.target.value,
                        }))
                      }
                      className="w-full text-xs px-3 py-2 rounded-xl outline-none"
                      style={fieldStyle}
                    />
                  </label>
                  <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                    <span className="block mb-1">Poids concurrent (0–1)</span>
                    <input
                      type="number"
                      min={0}
                      max={1}
                      step={0.05}
                      value={qualForm.weightCompetitor}
                      onChange={(event) =>
                        setQualForm((prev) => ({
                          ...prev,
                          weightCompetitor: event.target.value,
                        }))
                      }
                      className="w-full text-xs px-3 py-2 rounded-xl outline-none"
                      style={fieldStyle}
                    />
                  </label>
                  <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                    <span className="block mb-1">Seuil pertinence diagnostic (0–1)</span>
                    <input
                      type="number"
                      min={0}
                      max={1}
                      step={0.05}
                      value={qualForm.diagnosticRelevance}
                      onChange={(event) =>
                        setQualForm((prev) => ({
                          ...prev,
                          diagnosticRelevance: event.target.value,
                        }))
                      }
                      className="w-full text-xs px-3 py-2 rounded-xl outline-none"
                      style={fieldStyle}
                    />
                  </label>
                </div>

                <label className="block text-xs" style={{ color: "var(--va-text-muted)" }}>
                  <span className="block mb-1">
                    Termes géographiques de référence (virgules ou sauts de ligne)
                  </span>
                  <textarea
                    rows={3}
                    value={qualForm.geoReferenceTerms}
                    onChange={(event) =>
                      setQualForm((prev) => ({
                        ...prev,
                        geoReferenceTerms: event.target.value,
                      }))
                    }
                    className="w-full text-xs px-3 py-2 rounded-xl outline-none"
                    style={fieldStyle}
                  />
                </label>

                <div className="flex items-center gap-3">
                  <button
                    type="submit"
                    disabled={qualSettingsSave.isPending}
                    className="text-xs font-semibold px-4 py-2 rounded-xl"
                    style={{
                      background: qualSettingsSave.isPending
                        ? "#D6CBFA"
                        : "var(--gradient-soft)",
                      color: qualSettingsSave.isPending ? "var(--va-text-muted)" : "white",
                    }}
                  >
                    {qualSettingsSave.isPending
                      ? "Enregistrement…"
                      : "Enregistrer les paramètres"}
                  </button>
                  {qualSettingsQuery.isError && (
                    <span className="text-xs" style={{ color: "var(--va-danger)" }}>
                      {formatApiError(
                        qualSettingsQuery.error,
                        "Impossible de charger les paramètres du moteur.",
                      )}
                    </span>
                  )}
                </div>
              </form>
            </div>

            {/* Configuration QCV */}
            <div className="mb-6" style={cardStyle}>
              <div
                className="px-5 py-4"
                style={{ borderBottom: "1px solid var(--va-border)" }}
              >
                <h2 className="text-sm font-bold text-white">Configuration QCV</h2>
                <p className="text-xs mt-0.5" style={{ color: "var(--va-text-muted)" }}>
                  Niveau de soutien documentaire des hypothèses (Qualité /
                  Confiance / Valeur). Les valeurs par défaut conservent le
                  comportement historique. La QCV n'est pas la confiance LLM.
                </p>
              </div>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  qcvSettingsSave.mutate();
                }}
                className="px-5 py-4 space-y-4"
              >
                <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
                  <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                    <span className="block mb-1">Sources indépendantes min.</span>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      step={1}
                      value={qcvForm.minIndependent}
                      onChange={(event) =>
                        setQcvForm((prev) => ({
                          ...prev,
                          minIndependent: event.target.value,
                        }))
                      }
                      className="w-full text-xs px-3 py-2 rounded-xl outline-none"
                      style={fieldStyle}
                    />
                  </label>
                  <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                    <span className="block mb-1">Preuves exploitables min.</span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      step={1}
                      value={qcvForm.minExploitable}
                      onChange={(event) =>
                        setQcvForm((prev) => ({
                          ...prev,
                          minExploitable: event.target.value,
                        }))
                      }
                      className="w-full text-xs px-3 py-2 rounded-xl outline-none"
                      style={fieldStyle}
                    />
                  </label>
                  <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                    <span className="block mb-1">Pertinence minimale (0–1]</span>
                    {/* Les bornes et la cohérence sont validées côté backend ;
                        un step fixe rejetait la valeur métier par défaut 0.5. */}
                    <input
                      type="number"
                      min={0.01}
                      max={1}
                      step="any"
                      value={qcvForm.minRelevance}
                      onChange={(event) =>
                        setQcvForm((prev) => ({
                          ...prev,
                          minRelevance: event.target.value,
                        }))
                      }
                      className="w-full text-xs px-3 py-2 rounded-xl outline-none"
                      style={fieldStyle}
                    />
                  </label>
                  <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                    <span className="block mb-1">Note minimale source officielle</span>
                    <select
                      value={qcvForm.officialMinGrade}
                      onChange={(event) =>
                        setQcvForm((prev) => ({
                          ...prev,
                          officialMinGrade: event.target.value as "A" | "B",
                        }))
                      }
                      className="w-full text-xs px-3 py-2 rounded-xl outline-none"
                      style={fieldStyle}
                    >
                      <option value="A">A</option>
                      <option value="B">B</option>
                    </select>
                  </label>
                  <label className="text-xs flex items-center gap-2 pt-5" style={{ color: "var(--va-text)" }}>
                    <input
                      type="checkbox"
                      checked={qcvForm.allowSingleOfficial}
                      onChange={(event) =>
                        setQcvForm((prev) => ({
                          ...prev,
                          allowSingleOfficial: event.target.checked,
                        }))
                      }
                    />
                    Autoriser une source officielle unique
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                    <span className="block mb-1">Seuil supporté</span>
                    <input
                      type="number"
                      min={0}
                      max={1}
                      step={0.05}
                      value={qcvForm.supported}
                      onChange={(event) =>
                        setQcvForm((prev) => ({
                          ...prev,
                          supported: event.target.value,
                        }))
                      }
                      className="w-full text-xs px-3 py-2 rounded-xl outline-none"
                      style={fieldStyle}
                    />
                  </label>
                  <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                    <span className="block mb-1">Seuil partiellement supporté</span>
                    <input
                      type="number"
                      min={0}
                      max={1}
                      step={0.05}
                      value={qcvForm.partiallySupported}
                      onChange={(event) =>
                        setQcvForm((prev) => ({
                          ...prev,
                          partiallySupported: event.target.value,
                        }))
                      }
                      className="w-full text-xs px-3 py-2 rounded-xl outline-none"
                      style={fieldStyle}
                    />
                  </label>
                  <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                    <span className="block mb-1">Seuil contredit</span>
                    <input
                      type="number"
                      min={-1}
                      max={0}
                      step={0.05}
                      value={qcvForm.contradicted}
                      onChange={(event) =>
                        setQcvForm((prev) => ({
                          ...prev,
                          contradicted: event.target.value,
                        }))
                      }
                      className="w-full text-xs px-3 py-2 rounded-xl outline-none"
                      style={fieldStyle}
                    />
                  </label>
                </div>
                <p className="text-[11px]" style={{ color: "var(--va-text-muted)" }}>
                  Ordre requis : contradicted &lt; partiallySupported &lt;
                  supported.
                </p>

                <div className="flex items-center gap-3">
                  <button
                    type="submit"
                    disabled={qcvSettingsSave.isPending}
                    className="text-xs font-semibold px-4 py-2 rounded-xl"
                    style={{
                      background: qcvSettingsSave.isPending
                        ? "#D6CBFA"
                        : "var(--gradient-soft)",
                      color: qcvSettingsSave.isPending ? "var(--va-text-muted)" : "white",
                    }}
                  >
                    {qcvSettingsSave.isPending
                      ? "Enregistrement…"
                      : "Enregistrer la configuration QCV"}
                  </button>
                  {qcvSettingsQuery.isError && (
                    <span className="text-xs" style={{ color: "var(--va-danger)" }}>
                      {formatApiError(
                        qcvSettingsQuery.error,
                        "Impossible de charger la configuration QCV.",
                      )}
                    </span>
                  )}
                </div>
              </form>
            </div>

            {/* Mots-clés */}
            <div className="mb-6" style={cardStyle} id="keyword-editor">
              <div
                className="px-5 py-4 flex flex-wrap items-center justify-between gap-2"
                style={{ borderBottom: "1px solid var(--va-border)" }}
              >
                <div>
                  <h2 className="text-sm font-bold text-white">Mots-clés</h2>
                  <p className="text-xs mt-0.5" style={{ color: "var(--va-text-muted)" }}>
                    Un mot-clé est unique par phrase normalisée, groupe et langue.
                    Le poids est relatif entre mots-clés.
                  </p>
                </div>
                {editingKeywordId && (
                  <button
                    onClick={resetKeywordForm}
                    className="text-xs font-semibold px-3 py-1.5 rounded-xl"
                    style={{ ...actionButton, color: "var(--va-warning)" }}
                  >
                    Annuler la modification
                  </button>
                )}
              </div>

              <form
                onSubmit={submitKeyword}
                className="px-5 py-4 flex flex-wrap items-end gap-3"
                style={{ borderBottom: "1px solid var(--va-border)" }}
              >
                <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                  <span className="block mb-1">Phrase</span>
                  <input
                    value={keywordForm.phrase}
                    onChange={(event) =>
                      setKeywordForm((prev) => ({
                        ...prev,
                        phrase: event.target.value,
                      }))
                    }
                    placeholder="ex. hôtellerie durable"
                    className="text-xs px-3 py-2 rounded-xl outline-none"
                    style={{ ...fieldStyle, minWidth: 220 }}
                  />
                </label>
                <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                  <span className="block mb-1">Groupe</span>
                  <select
                    value={keywordForm.group}
                    onChange={(event) =>
                      setKeywordForm((prev) => ({
                        ...prev,
                        group: event.target.value as KeywordGroup,
                      }))
                    }
                    className="text-xs px-3 py-2 rounded-xl outline-none"
                    style={fieldStyle}
                  >
                    {GROUPS.map((group) => (
                      <option key={group.value} value={group.value}>
                        {group.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                  <span className="block mb-1">Poids</span>
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={keywordForm.weight}
                    onChange={(event) =>
                      setKeywordForm((prev) => ({
                        ...prev,
                        weight: event.target.value,
                      }))
                    }
                    className="text-xs px-3 py-2 rounded-xl outline-none"
                    style={{ ...fieldStyle, width: 80 }}
                  />
                </label>
                <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                  <span className="block mb-1">Langue</span>
                  <input
                    value={keywordForm.language}
                    onChange={(event) =>
                      setKeywordForm((prev) => ({
                        ...prev,
                        language: event.target.value,
                      }))
                    }
                    placeholder="und"
                    className="text-xs px-3 py-2 rounded-xl outline-none"
                    style={{ ...fieldStyle, width: 70 }}
                  />
                </label>
                <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                  <span className="block mb-1">Correspondance</span>
                  <select
                    value={keywordForm.match_mode}
                    onChange={(event) =>
                      setKeywordForm((prev) => ({
                        ...prev,
                        match_mode: event.target.value as MatchMode,
                      }))
                    }
                    className="text-xs px-3 py-2 rounded-xl outline-none"
                    style={fieldStyle}
                  >
                    {MATCH_MODES.map((mode) => (
                      <option key={mode.value} value={mode.value}>
                        {mode.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                  <span className="block mb-1">Alias (virgules)</span>
                  <input
                    value={keywordForm.aliases}
                    onChange={(event) =>
                      setKeywordForm((prev) => ({
                        ...prev,
                        aliases: event.target.value,
                      }))
                    }
                    placeholder="ex. tourisme durable"
                    className="text-xs px-3 py-2 rounded-xl outline-none"
                    style={{ ...fieldStyle, minWidth: 180 }}
                  />
                </label>
                <button
                  type="submit"
                  disabled={!keywordForm.phrase.trim() || keywordSave.isPending}
                  className="text-xs font-semibold px-4 py-2 rounded-xl"
                  style={{
                    background: keywordForm.phrase.trim()
                      ? "var(--gradient-soft)"
                      : "#D6CBFA",
                    color: keywordForm.phrase.trim() ? "white" : "var(--va-text-muted)",
                  }}
                >
                  {keywordSave.isPending
                    ? "Enregistrement…"
                    : editingKeywordId
                      ? "Mettre à jour"
                      : "Ajouter"}
                </button>
              </form>

              {GROUPS.map((group) => {
                const rows = keywordsByGroup[group.value] ?? [];
                return (
                  <div key={group.value}>
                    <div
                      className="px-5 py-3 flex flex-wrap items-center justify-between gap-2"
                      style={{
                        background: "rgba(15,17,23,0.5)",
                        borderBottom: "1px solid var(--va-border)",
                      }}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="inline-block w-2 h-2 rounded-full"
                          style={{ background: group.tone }}
                        />
                        <p className="text-xs font-bold" style={{ color: group.tone }}>
                          {group.label}
                        </p>
                        <span className="text-[11px]" style={{ color: "var(--va-text-muted)" }}>
                          {rows.length} valeur(s)
                        </span>
                      </div>
                      <p className="text-[11px] max-w-xl" style={{ color: "var(--va-text-muted)" }}>
                        {group.help}
                      </p>
                    </div>

                    {rows.length === 0 ? (
                      <p
                        className="px-5 py-4 text-xs"
                        style={{
                          color: "var(--va-text-muted)",
                          borderBottom: "1px solid var(--va-border)",
                        }}
                      >
                        Aucun mot-clé {group.label.toLowerCase()}.
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs" style={{ minWidth: 760 }}>
                          <thead>
                            <tr style={{ color: "var(--va-text-muted)" }}>
                              <th className="text-left font-medium px-5 py-2">
                                Phrase
                              </th>
                              <th className="text-right font-medium px-2 py-2">
                                Poids
                              </th>
                              <th className="text-left font-medium px-2 py-2">
                                Langue
                              </th>
                              <th className="text-left font-medium px-2 py-2">
                                Mode
                              </th>
                              <th className="text-left font-medium px-2 py-2">
                                Alias
                              </th>
                              <th className="text-left font-medium px-2 py-2">
                                État
                              </th>
                              <th className="text-right font-medium px-5 py-2">
                                Actions
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {rows.map((row) => (
                              <tr
                                key={row.id}
                                style={{ borderTop: "1px solid var(--va-border)" }}
                              >
                                <td className="px-5 py-2.5">
                                  <p className="font-semibold text-white">
                                    {row.phrase}
                                  </p>
                                  {row.normalized_phrase !== row.phrase && (
                                    <p
                                      className="text-[11px] font-mono"
                                      style={{ color: "var(--va-text-muted)" }}
                                    >
                                      {row.normalized_phrase}
                                    </p>
                                  )}
                                </td>
                                <td
                                  className="px-2 py-2.5 text-right tabular-nums"
                                  style={{ color: "var(--va-text)" }}
                                >
                                  {row.weight}
                                </td>
                                <td className="px-2 py-2.5" style={{ color: "var(--va-text-secondary)" }}>
                                  {row.language}
                                </td>
                                <td className="px-2 py-2.5" style={{ color: "var(--va-text-secondary)" }}>
                                  {MATCH_MODES.find(
                                    (mode) => mode.value === row.match_mode,
                                  )?.label ?? row.match_mode}
                                </td>
                                <td
                                  className="px-2 py-2.5 max-w-[180px] truncate"
                                  style={{ color: "var(--va-text-secondary)" }}
                                  title={row.aliases.join(", ")}
                                >
                                  {row.aliases.length > 0 ? row.aliases.join(", ") : "—"}
                                </td>
                                <td className="px-2 py-2.5">
                                  <span
                                    className="px-2 py-0.5 rounded-full text-[11px] font-semibold"
                                    style={
                                      row.is_active
                                        ? {
                                            background: "rgba(16,185,129,0.12)",
                                            color: "var(--va-success)",
                                          }
                                        : {
                                            background: "rgba(107,114,128,0.15)",
                                            color: "var(--va-text-secondary)",
                                          }
                                    }
                                  >
                                    {row.is_active ? "Actif" : "Inactif"}
                                  </span>
                                </td>
                                <td className="px-5 py-2.5">
                                  <div className="flex items-center justify-end gap-2">
                                    <button
                                      onClick={() => startKeywordEdit(row)}
                                      className="text-[11px] font-semibold px-2 py-1 rounded-lg"
                                      style={actionButton}
                                    >
                                      Modifier
                                    </button>
                                    <button
                                      onClick={() => keywordToggle.mutate(row)}
                                      disabled={keywordToggle.isPending}
                                      className="text-[11px] font-semibold px-2 py-1 rounded-lg"
                                      style={{
                                        ...actionButton,
                                        color: row.is_active ? "var(--va-warning)" : "var(--va-success)",
                                      }}
                                    >
                                      {row.is_active ? "Désactiver" : "Activer"}
                                    </button>
                                    <button
                                      onClick={() => {
                                        if (
                                          window.confirm(
                                            `Supprimer le mot-clé « ${row.phrase} » ? Les décisions existantes deviendront obsolètes jusqu'à une relance.`,
                                          )
                                        ) {
                                          keywordDelete.mutate(row);
                                        }
                                      }}
                                      disabled={keywordDelete.isPending}
                                      className="text-[11px] font-semibold px-2 py-1 rounded-lg"
                                      style={{ ...actionButton, color: "var(--va-danger)" }}
                                    >
                                      Supprimer
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Concurrents */}
            <div style={cardStyle} id="competitor-editor">
              <div
                className="px-5 py-4 flex flex-wrap items-center justify-between gap-2"
                style={{ borderBottom: "1px solid var(--va-border)" }}
              >
                <div>
                  <h2 className="text-sm font-bold text-white">Concurrents</h2>
                  <p className="text-xs mt-0.5" style={{ color: "var(--va-text-muted)" }}>
                    Un nom normalisé est unique par projet. Le score concurrent
                    s'appuie sur le nom, les alias et le site.
                  </p>
                </div>
                {editingCompetitorId && (
                  <button
                    onClick={resetCompetitorForm}
                    className="text-xs font-semibold px-3 py-1.5 rounded-xl"
                    style={{ ...actionButton, color: "var(--va-warning)" }}
                  >
                    Annuler la modification
                  </button>
                )}
              </div>

              <form
                onSubmit={submitCompetitor}
                className="px-5 py-4 flex flex-wrap items-end gap-3"
                style={{ borderBottom: "1px solid var(--va-border)" }}
              >
                <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                  <span className="block mb-1">Nom</span>
                  <input
                    value={competitorForm.name}
                    onChange={(event) =>
                      setCompetitorForm((prev) => ({
                        ...prev,
                        name: event.target.value,
                      }))
                    }
                    placeholder="ex. Groupe Riviera"
                    className="text-xs px-3 py-2 rounded-xl outline-none"
                    style={{ ...fieldStyle, minWidth: 200 }}
                  />
                </label>
                <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                  <span className="block mb-1">Type</span>
                  <select
                    value={competitorForm.type}
                    onChange={(event) =>
                      setCompetitorForm((prev) => ({
                        ...prev,
                        type: event.target.value as CompetitorType,
                      }))
                    }
                    className="text-xs px-3 py-2 rounded-xl outline-none"
                    style={fieldStyle}
                  >
                    <option value="DIRECT">Direct</option>
                    <option value="INDIRECT">Indirect</option>
                  </select>
                </label>
                <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                  <span className="block mb-1">Site (optionnel)</span>
                  <input
                    value={competitorForm.website}
                    onChange={(event) =>
                      setCompetitorForm((prev) => ({
                        ...prev,
                        website: event.target.value,
                      }))
                    }
                    placeholder="https://…"
                    className="text-xs px-3 py-2 rounded-xl outline-none"
                    style={{ ...fieldStyle, minWidth: 200 }}
                  />
                </label>
                <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                  <span className="block mb-1">Alias (virgules)</span>
                  <input
                    value={competitorForm.aliases}
                    onChange={(event) =>
                      setCompetitorForm((prev) => ({
                        ...prev,
                        aliases: event.target.value,
                      }))
                    }
                    placeholder="ex. Riviera Group"
                    className="text-xs px-3 py-2 rounded-xl outline-none"
                    style={{ ...fieldStyle, minWidth: 180 }}
                  />
                </label>
                <button
                  type="submit"
                  disabled={!competitorForm.name.trim() || competitorSave.isPending}
                  className="text-xs font-semibold px-4 py-2 rounded-xl"
                  style={{
                    background: competitorForm.name.trim()
                      ? "var(--gradient-soft)"
                      : "#D6CBFA",
                    color: competitorForm.name.trim() ? "white" : "var(--va-text-muted)",
                  }}
                >
                  {competitorSave.isPending
                    ? "Enregistrement…"
                    : editingCompetitorId
                      ? "Mettre à jour"
                      : "Ajouter"}
                </button>
              </form>

              {competitors.length === 0 ? (
                <p className="px-5 py-8 text-center text-xs" style={{ color: "var(--va-text-muted)" }}>
                  Aucun concurrent configuré. Le score concurrent restera nul tant
                  qu'aucun nom n'est ajouté.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs" style={{ minWidth: 720 }}>
                    <thead>
                      <tr style={{ color: "var(--va-text-muted)" }}>
                        <th className="text-left font-medium px-5 py-2">Nom</th>
                        <th className="text-left font-medium px-2 py-2">Type</th>
                        <th className="text-left font-medium px-2 py-2">Site</th>
                        <th className="text-left font-medium px-2 py-2">Alias</th>
                        <th className="text-left font-medium px-2 py-2">État</th>
                        <th className="text-right font-medium px-5 py-2">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {competitors.map((row) => (
                        <tr key={row.id} style={{ borderTop: "1px solid var(--va-border)" }}>
                          <td className="px-5 py-2.5">
                            <p className="font-semibold text-white">{row.name}</p>
                            {row.normalized_name !== row.name && (
                              <p
                                className="text-[11px] font-mono"
                                style={{ color: "var(--va-text-muted)" }}
                              >
                                {row.normalized_name}
                              </p>
                            )}
                          </td>
                          <td className="px-2 py-2.5" style={{ color: "var(--va-text-secondary)" }}>
                            {row.type === "DIRECT" ? "Direct" : "Indirect"}
                          </td>
                          <td
                            className="px-2 py-2.5 max-w-[200px] truncate"
                            style={{ color: "var(--va-text-secondary)" }}
                            title={row.website ?? undefined}
                          >
                            {row.website ?? "—"}
                          </td>
                          <td
                            className="px-2 py-2.5 max-w-[180px] truncate"
                            style={{ color: "var(--va-text-secondary)" }}
                            title={row.aliases.join(", ")}
                          >
                            {row.aliases.length > 0 ? row.aliases.join(", ") : "—"}
                          </td>
                          <td className="px-2 py-2.5">
                            <span
                              className="px-2 py-0.5 rounded-full text-[11px] font-semibold"
                              style={
                                row.is_active
                                  ? {
                                      background: "rgba(16,185,129,0.12)",
                                      color: "var(--va-success)",
                                    }
                                  : {
                                      background: "rgba(107,114,128,0.15)",
                                      color: "var(--va-text-secondary)",
                                    }
                              }
                            >
                              {row.is_active ? "Actif" : "Inactif"}
                            </span>
                          </td>
                          <td className="px-5 py-2.5">
                            <div className="flex items-center justify-end gap-2">
                              <button
                                onClick={() => startCompetitorEdit(row)}
                                className="text-[11px] font-semibold px-2 py-1 rounded-lg"
                                style={actionButton}
                              >
                                Modifier
                              </button>
                              <button
                                onClick={() => competitorToggle.mutate(row)}
                                disabled={competitorToggle.isPending}
                                className="text-[11px] font-semibold px-2 py-1 rounded-lg"
                                style={{
                                  ...actionButton,
                                  color: row.is_active ? "var(--va-warning)" : "var(--va-success)",
                                }}
                              >
                                {row.is_active ? "Désactiver" : "Activer"}
                              </button>
                              <button
                                onClick={() => {
                                  if (
                                    window.confirm(
                                      `Supprimer le concurrent « ${row.name} » ? Les décisions existantes deviendront obsolètes jusqu'à une relance.`,
                                    )
                                  ) {
                                    competitorDelete.mutate(row);
                                  }
                                }}
                                disabled={competitorDelete.isPending}
                                className="text-[11px] font-semibold px-2 py-1 rounded-lg"
                                style={{ ...actionButton, color: "var(--va-danger)" }}
                              >
                                Supprimer
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <p className="text-[11px] mt-4" style={{ color: "var(--va-text-muted)" }}>
              Les périmètres géographiques restent gérés depuis la fiche projet.
              Les routes d'écriture exigent un rôle autorisé (le rôle LECTEUR est
              refusé).
            </p>
          </>
        )}
      </div>
    </Layout>
  );
}
