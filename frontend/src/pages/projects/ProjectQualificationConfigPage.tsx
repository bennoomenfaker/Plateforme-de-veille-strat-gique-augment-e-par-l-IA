import { useMemo, useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Layout from "../../components/layout/Layout";
import {
  formatApiError,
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
    tone: "#60a5fa",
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
  background: "#161b27",
  border: "1px solid #1e2535",
  borderRadius: "1rem",
};

const fieldStyle: CSSProperties = {
  background: "#0f1117",
  color: "#e5e7eb",
  border: "1px solid #1e2535",
};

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

  const notify = (type: "success" | "error", msg: string) => {
    setNotification({ type, msg });
    window.setTimeout(() => setNotification(null), 7000);
  };

  const summaryQuery = useQuery<ConfigSummary>({
    queryKey: ["project-config", projectId, "summary"],
    queryFn: () =>
      projectConfigService.getSummary(projectId!).then((r) => r.data),
    enabled: !!projectId,
  });

  const keywordsQuery = useQuery<KeywordRow[]>({
    queryKey: ["project-config", projectId, "keywords"],
    queryFn: () =>
      projectConfigService.listKeywords(projectId!).then((r) => r.data),
    enabled: !!projectId,
  });

  const competitorsQuery = useQuery<CompetitorRow[]>({
    queryKey: ["project-config", projectId, "competitors"],
    queryFn: () =>
      projectConfigService.listCompetitors(projectId!).then((r) => r.data),
    enabled: !!projectId,
  });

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
    mutationFn: (input: { id: string | null; payload: KeywordInput }) =>
      input.id
        ? projectConfigService.updateKeyword(projectId!, input.id, input.payload)
        : projectConfigService.createKeyword(projectId!, input.payload),
    onSuccess: (response, input) => {
      invalidate();
      resetKeywordForm();
      notify(
        "success",
        `Mot-clé ${input.id ? "mis à jour" : "ajouté"} — configuration v${response.data.config_version}. Relancez la qualification pour appliquer aux documents existants.`,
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
    mutationFn: (input: { id: string | null; payload: CompetitorInput }) =>
      input.id
        ? projectConfigService.updateCompetitor(
            projectId!,
            input.id,
            input.payload,
          )
        : projectConfigService.createCompetitor(projectId!, input.payload),
    onSuccess: (response, input) => {
      invalidate();
      resetCompetitorForm();
      notify(
        "success",
        `Concurrent ${input.id ? "mis à jour" : "ajouté"} — configuration v${response.data.config_version}.`,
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
    summaryQuery.isLoading || keywordsQuery.isLoading || competitorsQuery.isLoading;
  const loadError =
    summaryQuery.error ?? keywordsQuery.error ?? competitorsQuery.error;

  const actionButton: CSSProperties = {
    background: "#0f1117",
    color: "#9ca3af",
    border: "1px solid #1e2535",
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
                    color: "#34d399",
                    border: "1px solid rgba(16,185,129,0.2)",
                  }
                : {
                    background: "rgba(239,68,68,0.1)",
                    color: "#f87171",
                    border: "1px solid rgba(239,68,68,0.2)",
                  }
            }
          >
            {notification.msg}
          </div>
        )}

        <div
          className="flex items-center gap-2 mb-6 text-xs"
          style={{ color: "#6b7280" }}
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
          <span style={{ color: "#e5e7eb" }}>Configuration de qualification</span>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl font-bold text-white">
              Configuration de qualification
            </h1>
            <p className="text-sm mt-1 max-w-2xl" style={{ color: "#6b7280" }}>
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
                  ? "#1e2535"
                  : "linear-gradient(135deg,#0f766e,#14b8a6)",
                color: runMutation.isPending ? "#6b7280" : "white",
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
              color: "#99f6e4",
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
              style={{ color: runResult.failed > 0 ? "#f87171" : "#99f6e4" }}
            >
              Échecs : <strong>{runResult.failed}</strong>
            </span>
          </div>
        )}

        {loading ? (
          <div className="py-20 text-center text-sm" style={{ color: "#6b7280" }}>
            Chargement de la configuration…
          </div>
        ) : loadError ? (
          <div className="py-20 text-center">
            <p className="text-sm font-medium" style={{ color: "#f87171" }}>
              {formatApiError(loadError, "Impossible de charger la configuration.")}
            </p>
            <button
              onClick={() => {
                summaryQuery.refetch();
                keywordsQuery.refetch();
                competitorsQuery.refetch();
              }}
              className="mt-3 text-xs font-semibold px-4 py-2 rounded-xl"
              style={actionButton}
            >
              Réessayer
            </button>
          </div>
        ) : (
          <>
            {/* Résumé */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
              <div className="rounded-2xl p-4" style={cardStyle}>
                <p className="text-[11px] uppercase tracking-wide" style={{ color: "#6b7280" }}>
                  Version de configuration
                </p>
                <p className="text-xl font-bold text-white mt-1">
                  v{summary?.config_version ?? "?"}
                </p>
                <p
                  className="text-[11px] mt-1 font-mono truncate"
                  title={summary?.config_hash}
                  style={{ color: "#4b5568" }}
                >
                  hash {summary?.config_hash?.slice(0, 12) ?? "—"}…
                </p>
              </div>
              <div className="rounded-2xl p-4" style={cardStyle}>
                <p className="text-[11px] uppercase tracking-wide" style={{ color: "#6b7280" }}>
                  Mots-clés actifs
                </p>
                <p className="text-xl font-bold text-white mt-1">
                  {summary?.keywords.active ?? 0}
                  <span className="text-sm font-normal" style={{ color: "#6b7280" }}>
                    {" "}
                    / {summary?.keywords.total ?? 0}
                  </span>
                </p>
                <p className="text-[11px] mt-1" style={{ color: "#4b5568" }}>
                  R {summary?.keywords.active_by_group.REQUIRED ?? 0} · C{" "}
                  {summary?.keywords.active_by_group.CONTEXT ?? 0} · E{" "}
                  {summary?.keywords.active_by_group.EXCLUDED ?? 0}
                </p>
              </div>
              <div className="rounded-2xl p-4" style={cardStyle}>
                <p className="text-[11px] uppercase tracking-wide" style={{ color: "#6b7280" }}>
                  Concurrents actifs
                </p>
                <p className="text-xl font-bold text-white mt-1">
                  {summary?.competitors.active ?? 0}
                  <span className="text-sm font-normal" style={{ color: "#6b7280" }}>
                    {" "}
                    / {summary?.competitors.total ?? 0}
                  </span>
                </p>
                <p className="text-[11px] mt-1" style={{ color: "#4b5568" }}>
                  Score concurrent du moteur
                </p>
              </div>
              <div className="rounded-2xl p-4" style={cardStyle}>
                <p className="text-[11px] uppercase tracking-wide" style={{ color: "#6b7280" }}>
                  Périmètres géographiques
                </p>
                <p className="text-xl font-bold text-white mt-1">
                  {summary?.perimeters.active ?? 0}
                  <span className="text-sm font-normal" style={{ color: "#6b7280" }}>
                    {" "}
                    / {summary?.perimeters.total ?? 0}
                  </span>
                </p>
                <p className="text-[11px] mt-1" style={{ color: "#4b5568" }}>
                  Auto-exclusion {summary?.auto_exclude ? "activée" : "désactivée"}
                </p>
              </div>
            </div>

            {/* Mots-clés */}
            <div className="mb-6" style={cardStyle} id="keyword-editor">
              <div
                className="px-5 py-4 flex flex-wrap items-center justify-between gap-2"
                style={{ borderBottom: "1px solid #1e2535" }}
              >
                <div>
                  <h2 className="text-sm font-bold text-white">Mots-clés</h2>
                  <p className="text-xs mt-0.5" style={{ color: "#6b7280" }}>
                    Un mot-clé est unique par phrase normalisée, groupe et langue.
                    Le poids est relatif entre mots-clés.
                  </p>
                </div>
                {editingKeywordId && (
                  <button
                    onClick={resetKeywordForm}
                    className="text-xs font-semibold px-3 py-1.5 rounded-xl"
                    style={{ ...actionButton, color: "#fbbf24" }}
                  >
                    Annuler la modification
                  </button>
                )}
              </div>

              <form
                onSubmit={submitKeyword}
                className="px-5 py-4 flex flex-wrap items-end gap-3"
                style={{ borderBottom: "1px solid #1e2535" }}
              >
                <label className="text-xs" style={{ color: "#6b7280" }}>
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
                <label className="text-xs" style={{ color: "#6b7280" }}>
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
                <label className="text-xs" style={{ color: "#6b7280" }}>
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
                <label className="text-xs" style={{ color: "#6b7280" }}>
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
                <label className="text-xs" style={{ color: "#6b7280" }}>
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
                <label className="text-xs" style={{ color: "#6b7280" }}>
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
                      ? "linear-gradient(135deg,#3b82f6,#6366f1)"
                      : "#1e2535",
                    color: keywordForm.phrase.trim() ? "white" : "#4b5568",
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
                        borderBottom: "1px solid #1e2535",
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
                        <span className="text-[11px]" style={{ color: "#6b7280" }}>
                          {rows.length} valeur(s)
                        </span>
                      </div>
                      <p className="text-[11px] max-w-xl" style={{ color: "#4b5568" }}>
                        {group.help}
                      </p>
                    </div>

                    {rows.length === 0 ? (
                      <p
                        className="px-5 py-4 text-xs"
                        style={{
                          color: "#4b5568",
                          borderBottom: "1px solid #1e2535",
                        }}
                      >
                        Aucun mot-clé {group.label.toLowerCase()}.
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs" style={{ minWidth: 760 }}>
                          <thead>
                            <tr style={{ color: "#6b7280" }}>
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
                                style={{ borderTop: "1px solid #1e2535" }}
                              >
                                <td className="px-5 py-2.5">
                                  <p className="font-semibold text-white">
                                    {row.phrase}
                                  </p>
                                  {row.normalized_phrase !== row.phrase && (
                                    <p
                                      className="text-[11px] font-mono"
                                      style={{ color: "#4b5568" }}
                                    >
                                      {row.normalized_phrase}
                                    </p>
                                  )}
                                </td>
                                <td
                                  className="px-2 py-2.5 text-right tabular-nums"
                                  style={{ color: "#d1d5db" }}
                                >
                                  {row.weight}
                                </td>
                                <td className="px-2 py-2.5" style={{ color: "#9ca3af" }}>
                                  {row.language}
                                </td>
                                <td className="px-2 py-2.5" style={{ color: "#9ca3af" }}>
                                  {MATCH_MODES.find(
                                    (mode) => mode.value === row.match_mode,
                                  )?.label ?? row.match_mode}
                                </td>
                                <td
                                  className="px-2 py-2.5 max-w-[180px] truncate"
                                  style={{ color: "#9ca3af" }}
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
                                            color: "#34d399",
                                          }
                                        : {
                                            background: "rgba(107,114,128,0.15)",
                                            color: "#9ca3af",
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
                                        color: row.is_active ? "#fbbf24" : "#34d399",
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
                                      style={{ ...actionButton, color: "#f87171" }}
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
                style={{ borderBottom: "1px solid #1e2535" }}
              >
                <div>
                  <h2 className="text-sm font-bold text-white">Concurrents</h2>
                  <p className="text-xs mt-0.5" style={{ color: "#6b7280" }}>
                    Un nom normalisé est unique par projet. Le score concurrent
                    s'appuie sur le nom, les alias et le site.
                  </p>
                </div>
                {editingCompetitorId && (
                  <button
                    onClick={resetCompetitorForm}
                    className="text-xs font-semibold px-3 py-1.5 rounded-xl"
                    style={{ ...actionButton, color: "#fbbf24" }}
                  >
                    Annuler la modification
                  </button>
                )}
              </div>

              <form
                onSubmit={submitCompetitor}
                className="px-5 py-4 flex flex-wrap items-end gap-3"
                style={{ borderBottom: "1px solid #1e2535" }}
              >
                <label className="text-xs" style={{ color: "#6b7280" }}>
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
                <label className="text-xs" style={{ color: "#6b7280" }}>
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
                <label className="text-xs" style={{ color: "#6b7280" }}>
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
                <label className="text-xs" style={{ color: "#6b7280" }}>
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
                      ? "linear-gradient(135deg,#3b82f6,#6366f1)"
                      : "#1e2535",
                    color: competitorForm.name.trim() ? "white" : "#4b5568",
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
                <p className="px-5 py-8 text-center text-xs" style={{ color: "#4b5568" }}>
                  Aucun concurrent configuré. Le score concurrent restera nul tant
                  qu'aucun nom n'est ajouté.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs" style={{ minWidth: 720 }}>
                    <thead>
                      <tr style={{ color: "#6b7280" }}>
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
                        <tr key={row.id} style={{ borderTop: "1px solid #1e2535" }}>
                          <td className="px-5 py-2.5">
                            <p className="font-semibold text-white">{row.name}</p>
                            {row.normalized_name !== row.name && (
                              <p
                                className="text-[11px] font-mono"
                                style={{ color: "#4b5568" }}
                              >
                                {row.normalized_name}
                              </p>
                            )}
                          </td>
                          <td className="px-2 py-2.5" style={{ color: "#9ca3af" }}>
                            {row.type === "DIRECT" ? "Direct" : "Indirect"}
                          </td>
                          <td
                            className="px-2 py-2.5 max-w-[200px] truncate"
                            style={{ color: "#9ca3af" }}
                            title={row.website ?? undefined}
                          >
                            {row.website ?? "—"}
                          </td>
                          <td
                            className="px-2 py-2.5 max-w-[180px] truncate"
                            style={{ color: "#9ca3af" }}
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
                                      color: "#34d399",
                                    }
                                  : {
                                      background: "rgba(107,114,128,0.15)",
                                      color: "#9ca3af",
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
                                  color: row.is_active ? "#fbbf24" : "#34d399",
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
                                style={{ ...actionButton, color: "#f87171" }}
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

            <p className="text-[11px] mt-4" style={{ color: "#4b5568" }}>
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
