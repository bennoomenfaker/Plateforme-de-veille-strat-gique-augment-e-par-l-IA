import { CriticalityBadge } from '../../components/criticality/criticality';
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Layout from "../../components/layout/Layout";
import CraapBadge, { type CraapDocumentEntry } from "../../components/CraapBadge";
import { formatApiError, insightService, qualificationService } from "../../services/api";

type Decision = "KEEP" | "REVIEW" | "EXCLUDE";
type GeoDecision = "DIRECT" | "INDIRECT" | "OUT_OF_SCOPE" | "UNKNOWN";
type Trigger = "MANUAL" | "COLLECTION" | "RECONFIGURATION";

interface CraapSummary {
  max: number;
  min: number;
  evaluated: number;
  notScored: number;
  belowThreshold: number;
  mean: number | null;
  documents: CraapDocumentEntry[];
}

interface Reason {
  code: string;
  severity: "INFO" | "POSITIVE" | "WARNING" | "BLOCKING" | string;
  message: string;
}

interface HistoryEntry {
  id: string;
  decision: Decision;
  geo_decision: GeoDecision;
  trigger: Trigger;
  evaluated_at: string;
  config_version: number;
  config_hash: string;
  supersedes_id: string | null;
  relevance_score: number;
}

interface QualificationDocument {
  id: string;
  title: string | null;
  source_type: string | null;
  source_name: string | null;
  source_url: string | null;
  article_url: string | null;
  published_at: string | null;
  language: string | null;
  word_count: number | null;
  content_excerpt: string | null;
}

interface Qualification {
  id: string;
  project_id: string;
  processed_item_id: string;
  decision: Decision;
  geo_decision: GeoDecision;
  relevance_score: number;
  keyword_score: number;
  geo_score: number;
  competitor_score: number;
  found_required: string[];
  found_context: string[];
  found_excluded: string[];
  found_perimeters: string[];
  found_competitors: string[];
  reasons: Reason[];
  config_version: number;
  config_hash: string;
  trigger: Trigger;
  evaluated_at: string;
  supersedes_id: string | null;
  document: QualificationDocument | null;
  matches?: unknown;
}

interface ListResponse {
  data: Qualification[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

interface SummaryResponse {
  total_processed: number;
  total_qualified: number;
  unqualified: number;
  coverage: number;
  counts: Record<Decision, number>;
}

const DECISION_STYLE: Record<
  Decision,
  { bg: string; color: string; border: string; label: string }
> = {
  KEEP: {
    bg: "rgba(16,185,129,0.12)",
    color: "var(--va-success)",
    border: "rgba(16,185,129,0.25)",
    label: "Conserver",
  },
  REVIEW: {
    bg: "rgba(251,191,36,0.12)",
    color: "var(--va-warning)",
    border: "rgba(251,191,36,0.25)",
    label: "À revoir",
  },
  EXCLUDE: {
    bg: "rgba(239,68,68,0.12)",
    color: "var(--va-danger)",
    border: "rgba(239,68,68,0.25)",
    label: "Exclure",
  },
};

const GEO_LABEL: Record<GeoDecision, string> = {
  DIRECT: "Direct",
  INDIRECT: "Indirect",
  OUT_OF_SCOPE: "Hors périmètre",
  UNKNOWN: "Inconnu",
};

const GEO_STYLE: Record<GeoDecision, { color: string }> = {
  DIRECT: { color: "var(--va-success)" },
  INDIRECT: { color: "var(--va-text-secondary)" },
  OUT_OF_SCOPE: { color: "var(--va-danger)" },
  UNKNOWN: { color: "var(--va-text-muted)" },
};

const TRIGGER_LABEL: Record<Trigger, string> = {
  MANUAL: "Manuelle",
  COLLECTION: "Pipeline de collecte",
  RECONFIGURATION: "Reconfiguration",
};

const SEVERITY_COLOR: Record<string, string> = {
  BLOCKING: "#f87171",
  WARNING: "#fbbf24",
  POSITIVE: "#34d399",
  INFO: "#C8AAFF",
};

const cardStyle: React.CSSProperties = {
  background: "var(--va-surface)",
  border: "1px solid var(--va-border)",
  borderRadius: "1rem",
  padding: "1.25rem",
};

const formatDate = (value?: string | null) => {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const formatScore = (value: number) => `${Math.round((value ?? 0) * 100)} %`;

function DecisionBadge({ decision }: { decision: Decision }) {
  const style = DECISION_STYLE[decision];
  return (
    <span
      className="text-[10px] font-bold px-2 py-0.5 rounded-md whitespace-nowrap"
      style={{
        background: style.bg,
        color: style.color,
        border: `1px solid ${style.border}`,
      }}
    >
      {decision} · {style.label}
    </span>
  );
}

function List({ label, values }: { label: string; values?: string[] }) {
  if (!values || values.length === 0) return null;
  return (
    <div>
      <p
        className="text-[10px] font-bold uppercase tracking-widest mb-1.5"
        style={{ color: "var(--va-text-muted)" }}
      >
        {label}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {values.map((value) => (
          <span
            key={value}
            className="text-xs px-2 py-0.5 rounded-md"
            style={{
              background: "var(--va-surface-sunken)",
              color: "var(--va-text)",
              border: "1px solid var(--va-border)",
            }}
          >
            {value}
          </span>
        ))}
      </div>
    </div>
  );
}

export default function ProjectQualificationsPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const queryClient = useQueryClient();

  const [page, setPage] = useState(1);
  const [decision, setDecision] = useState<"" | Decision>("");
  const [geo, setGeo] = useState<"" | GeoDecision>("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notification, setNotification] = useState<{
    type: "success" | "error";
    msg: string;
  } | null>(null);
  const limit = 20;

  const notify = (type: "success" | "error", msg: string) => {
    setNotification({ type, msg });
    window.setTimeout(() => setNotification(null), 6000);
  };

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ["qualifications", projectId] });
    queryClient.invalidateQueries({
      queryKey: ["qualifications-summary", projectId],
    });
    queryClient.invalidateQueries({
      queryKey: ["qualification-detail", projectId],
    });
    queryClient.invalidateQueries({ queryKey: ["craap-evaluations", projectId] });
    queryClient.invalidateQueries({ queryKey: ["craap-document", projectId] });
    queryClient.invalidateQueries({ queryKey: ["craap-evaluation-detail", projectId] });
  };

  const { data: summary } = useQuery<SummaryResponse>({
    queryKey: ["qualifications-summary", projectId],
    queryFn: () =>
      qualificationService.getSummary(projectId!).then((r) => r.data),
    enabled: !!projectId,
  });

  const { data, isLoading, isError, error, refetch } = useQuery<ListResponse>({
    queryKey: ["qualifications", projectId, page, decision, geo, search],
    queryFn: () =>
      qualificationService
        .getList(projectId!, {
          page,
          limit,
          decision: decision || undefined,
          geo_decision: geo || undefined,
          search: search || undefined,
        })
        .then((r) => r.data),
    enabled: !!projectId,
  });

  const { data: detail, isLoading: detailLoading } = useQuery<{
    qualification: Qualification;
    history: HistoryEntry[];
    history_count: number;
    is_current: boolean;
  }>({
    queryKey: ["qualification-detail", projectId, selectedId],
    queryFn: () =>
      qualificationService.getById(projectId!, selectedId!).then((r) => r.data),
    enabled: !!projectId && !!selectedId,
  });

  const runMutation = useMutation({
    mutationFn: (onlyStale: boolean) =>
      qualificationService.run(projectId!, { limit: 100, onlyStale }),
    onSuccess: (res, onlyStale) => {
      invalidateAll();
      notify(
        "success",
        `${onlyStale ? "Re-qualification des documents obsolètes" : "Re-qualification forcée"} : ` +
          `${res.data.created} créée(s) · ${res.data.unchanged} inchangée(s) · ${res.data.failed} échec(s)`,
      );
    },
    onError: (err) =>
      notify(
        "error",
        formatApiError(err, "Impossible de lancer la requalification."),
      ),
  });

  const qualifyMutation = useMutation({
    mutationFn: (processedItemId: string) =>
      qualificationService.qualifyItem(projectId!, processedItemId),
    onSuccess: (res) => {
      invalidateAll();
      notify(
        "success",
        res.data.created
          ? "Nouvelle décision enregistrée."
          : "Configuration et document inchangés : aucune nouvelle décision (idempotent).",
      );
    },
    onError: (err) =>
      notify(
        "error",
        formatApiError(err, "Impossible de qualifier ce document."),
      ),
  });

  const { data: craap } = useQuery<CraapSummary>({
    queryKey: ["craap-summary", projectId],
    queryFn: () => insightService.getCraapSummary(projectId!).then((r) => r.data as CraapSummary),
    enabled: !!projectId,
  });
  const craapByDocument = new Map<string, CraapDocumentEntry>();
  for (const document of craap?.documents ?? []) {
    craapByDocument.set(document.processedItemId, document);
  }

  const rows = data?.data ?? [];
  const hasFilters = !!decision || !!geo || !!search;

  const headerCounters = useMemo(() => {
    const counts = summary?.counts ?? { KEEP: 0, REVIEW: 0, EXCLUDE: 0 };
    return [
      {
        key: "KEEP" as const,
        label: "Conserver",
        value: counts.KEEP,
        color: "var(--va-success)",
      },
      {
        key: "REVIEW" as const,
        label: "À revoir",
        value: counts.REVIEW,
        color: "var(--va-warning)",
      },
      {
        key: "EXCLUDE" as const,
        label: "Exclure",
        value: counts.EXCLUDE,
        color: "var(--va-danger)",
      },
    ];
  }, [summary]);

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
          <span style={{ color: "var(--va-text)" }}>Qualification</span>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
          <div>
            <h1 className="text-2xl font-bold text-white">
              Qualification des documents
            </h1>
            <p className="text-sm mt-1" style={{ color: "var(--va-text-muted)" }}>
              Décisions de filtrage du moteur — elles ne sont pas des
              conclusions analytiques.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              to={`/projects/${projectId}/craap`}
              className="text-xs font-semibold px-3 py-2.5 rounded-xl transition"
              style={{
                background: "rgba(165,119,255,0.14)",
                color: "var(--va-accent-text)",
                border: "1px solid var(--va-border)",
              }}
              data-testid="qualifications-craap-link"
            >
              Évaluations CRAAP
            </Link>
            <button
              onClick={() => runMutation.mutate(true)}
              disabled={runMutation.isPending}
              className="text-sm font-semibold px-5 py-2.5 rounded-xl transition"
              style={{
                background: runMutation.isPending
                  ? "#D6CBFA"
                  : "var(--gradient-soft)",
                color: runMutation.isPending ? "var(--va-text-muted)" : "white",
                cursor: runMutation.isPending ? "not-allowed" : "pointer",
              }}
            >
              {runMutation.isPending
                ? "Qualification en cours…"
                : "Qualifier les documents en attente"}
            </button>
            <button
              onClick={() => runMutation.mutate(false)}
              disabled={runMutation.isPending}
              className="text-xs font-semibold px-3 py-2.5 rounded-xl transition"
              style={{
                background: "var(--va-surface)",
                color: "var(--va-text-secondary)",
                border: "1px solid var(--va-border)",
              }}
              title="Relance le moteur sur tout le lot, même sans changement (max 100)"
            >
              Forcer le lot
            </button>
          </div>
        </div>

        {/* Compteurs */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mb-8">
          {headerCounters.map((counter) => (
            <div key={counter.key} style={cardStyle}>
              <p className="text-xs mb-1" style={{ color: "var(--va-text-muted)" }}>
                {counter.label}
              </p>
              <p
                className="text-2xl font-bold"
                style={{ color: counter.color }}
              >
                {counter.value}
              </p>
            </div>
          ))}
          <div style={cardStyle}>
            <p className="text-xs mb-1" style={{ color: "var(--va-text-muted)" }}>
              Qualifiés / traités
            </p>
            <p className="text-2xl font-bold" style={{ color: "var(--va-accent-text)" }}>
              {summary
                ? `${summary.total_qualified} / ${summary.total_processed}`
                : "—"}
            </p>
            <p className="text-[10px] mt-1" style={{ color: "var(--va-text-muted)" }}>
              {summary
                ? `${Math.round(summary.coverage * 100)} % de couverture`
                : ""}
            </p>
          </div>
        </div>

        {/* Filtres */}
        <div style={{ ...cardStyle, marginBottom: "1.5rem" }}>
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex flex-wrap gap-1.5">
              <button
                onClick={() => {
                  setDecision("");
                  setPage(1);
                }}
                className="text-xs font-semibold px-3 py-1.5 rounded-xl transition"
                style={
                  decision === ""
                    ? {
                        background: "var(--gradient-soft)",
                        color: "white",
                      }
                    : {
                        background: "var(--va-surface-sunken)",
                        color: "var(--va-text-muted)",
                        border: "1px solid var(--va-border)",
                      }
                }
              >
                Toutes
              </button>
              {(["KEEP", "REVIEW", "EXCLUDE"] as Decision[]).map((value) => (
                <button
                  key={value}
                  onClick={() => {
                    setDecision(value);
                    setPage(1);
                  }}
                  className="text-xs font-semibold px-3 py-1.5 rounded-xl transition"
                  style={
                    decision === value
                      ? {
                          background: DECISION_STYLE[value].bg,
                          color: DECISION_STYLE[value].color,
                          border: `1px solid ${DECISION_STYLE[value].border}`,
                        }
                      : {
                          background: "var(--va-surface-sunken)",
                          color: "var(--va-text-muted)",
                          border: "1px solid var(--va-border)",
                        }
                  }
                >
                  {value}
                </button>
              ))}
            </div>

            <select
              value={geo}
              onChange={(event) => {
                setGeo(event.target.value as "" | GeoDecision);
                setPage(1);
              }}
              className="text-xs px-3 py-1.5 rounded-xl"
              style={{
                background: "var(--va-surface-sunken)",
                color: "var(--va-text-secondary)",
                border: "1px solid var(--va-border)",
              }}
            >
              <option value="">Toutes géographies</option>
              {(
                [
                  "DIRECT",
                  "INDIRECT",
                  "OUT_OF_SCOPE",
                  "UNKNOWN",
                ] as GeoDecision[]
              ).map((value) => (
                <option key={value} value={value}>
                  {GEO_LABEL[value]}
                </option>
              ))}
            </select>

            <form
              className="flex items-center gap-2 ml-auto"
              onSubmit={(event) => {
                event.preventDefault();
                setSearch(searchInput.trim());
                setPage(1);
              }}
            >
              <input
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="Titre, source, URL…"
                className="text-xs px-3 py-1.5 rounded-xl outline-none"
                style={{
                  background: "var(--va-surface-sunken)",
                  color: "var(--va-text)",
                  border: "1px solid var(--va-border)",
                  minWidth: "200px",
                }}
              />
              <button
                type="submit"
                className="text-xs font-semibold px-3 py-1.5 rounded-xl"
                style={{
                  background: "var(--va-border)",
                  color: "var(--va-text-secondary)",
                  border: "1px solid var(--va-border-strong)",
                }}
              >
                Rechercher
              </button>
              {hasFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setDecision("");
                    setGeo("");
                    setSearch("");
                    setSearchInput("");
                    setPage(1);
                  }}
                  className="text-xs px-2 py-1.5"
                  style={{ color: "var(--va-text-muted)" }}
                >
                  Réinitialiser
                </button>
              )}
            </form>
          </div>
        </div>

        {/* Liste */}
        <div
          style={{
            background: "var(--va-surface)",
            border: "1px solid var(--va-border)",
            borderRadius: "1rem",
          }}
          className="overflow-hidden"
        >
          {isLoading ? (
            <div
              className="py-16 text-center text-sm"
              style={{ color: "var(--va-text-muted)" }}
            >
              Chargement des décisions…
            </div>
          ) : isError ? (
            <div className="py-16 text-center">
              <p
                className="text-sm font-medium mb-2"
                style={{ color: "var(--va-danger)" }}
              >
                {formatApiError(
                  error,
                  "Impossible de charger les qualifications.",
                )}
              </p>
              <button
                onClick={() => refetch()}
                className="text-xs px-3 py-1.5 rounded-lg"
                style={{
                  background: "var(--va-surface-sunken)",
                  color: "var(--va-text-secondary)",
                  border: "1px solid var(--va-border)",
                }}
              >
                Réessayer
              </button>
            </div>
          ) : rows.length === 0 ? (
            <div className="py-16 text-center">
              <p className="text-4xl mb-3">🎯</p>
              <p className="text-sm font-medium" style={{ color: "var(--va-text-secondary)" }}>
                {hasFilters
                  ? "Aucun document ne correspond aux filtres"
                  : "Aucun document qualifié"}
              </p>
              <p className="text-xs mt-1" style={{ color: "var(--va-text-muted)" }}>
                {hasFilters
                  ? "Modifiez ou réinitialisez les filtres."
                  : "Lancez une qualification pour obtenir des décisions."}
              </p>
            </div>
          ) : (
            <>
              <div
                className="grid px-5 py-3 text-[10px] font-bold uppercase tracking-widest"
                style={{
                  gridTemplateColumns: "150px 1fr 110px 90px 90px",
                  color: "var(--va-text-muted)",
                  borderBottom: "1px solid var(--va-border)",
                  background: "var(--va-surface-sunken)",
                }}
              >
                <span>Décision</span>
                <span>Document</span>
                <span>Géographie</span>
                <span>Pertinence</span>
                <span>Évalué le</span>
              </div>

              {rows.map((row) => (
                <div
                  key={row.id}
                  onClick={() => setSelectedId(row.id)}
                  className="grid px-5 py-4 items-center hover:bg-violet-500/10 transition cursor-pointer"
                  style={{
                    gridTemplateColumns: "150px 1fr 110px 90px 90px",
                    borderBottom: "1px solid var(--va-border)",
                  }}
                >
                  <div>
                    <DecisionBadge decision={row.decision} />
                  </div>
                  <div className="min-w-0 pr-4">
                    <p className="text-sm font-semibold text-white leading-snug mb-0.5 line-clamp-1">
                      {row.document?.title || "Sans titre"}
                    </p>
                    <p
                      className="text-xs line-clamp-1"
                      style={{ color: "var(--va-text-muted)" }}
                    >
                      {row.document?.source_name || "Source inconnue"}
                      {row.reasons?.[0]?.message
                        ? ` · ${row.reasons[0].message}`
                        : ""}
                    </p>
                    {row.decision !== "EXCLUDE" && (
                      <CriticalityBadge projectId={projectId!} itemId={row.processed_item_id} />
                    )}
                    {craap && (
                      <CraapBadge entry={craapByDocument.get(row.processed_item_id)} max={craap.max} min={craap.min} />
                    )}
                  </div>
                  <div
                    className="text-xs"
                    style={{ color: GEO_STYLE[row.geo_decision].color }}
                  >
                    {GEO_LABEL[row.geo_decision]}
                  </div>
                  <div
                    className="text-xs font-semibold"
                    style={{ color: "var(--va-text)" }}
                  >
                    {formatScore(row.relevance_score)}
                  </div>
                  <div className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                    {formatDate(row.evaluated_at)}
                  </div>
                </div>
              ))}

              {data && data.pages > 1 && (
                <div
                  className="px-5 py-4 flex items-center justify-between"
                  style={{ borderTop: "1px solid var(--va-border)" }}
                >
                  <button
                    onClick={() =>
                      setPage((current) => Math.max(1, current - 1))
                    }
                    disabled={page === 1}
                    className="text-xs px-3 py-1.5 rounded-lg"
                    style={{
                      background: "var(--va-surface-sunken)",
                      color: page === 1 ? "var(--va-text-muted)" : "var(--va-text-secondary)",
                      border: "1px solid var(--va-border)",
                    }}
                  >
                    Précédent
                  </button>
                  <span className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                    Page {data.page} / {data.pages} · {data.total} décision(s)
                  </span>
                  <button
                    onClick={() =>
                      setPage((current) => Math.min(data.pages, current + 1))
                    }
                    disabled={page === data.pages}
                    className="text-xs px-3 py-1.5 rounded-lg"
                    style={{
                      background: "var(--va-surface-sunken)",
                      color: page === data.pages ? "var(--va-text-muted)" : "var(--va-text-secondary)",
                      border: "1px solid var(--va-border)",
                    }}
                  >
                    Suivant
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Détail */}
      {selectedId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(0,0,0,0.8)" }}
          onClick={() => setSelectedId(null)}
        >
          <div
            onClick={(event) => event.stopPropagation()}
            style={{
              background: "var(--va-surface)",
              border: "1px solid var(--va-border)",
              borderRadius: "1.25rem",
              maxWidth: "820px",
              width: "100%",
              maxHeight: "88vh",
              overflow: "auto",
              padding: "2rem",
            }}
          >
            {detailLoading || !detail ? (
              <div
                className="py-16 text-center text-sm"
                style={{ color: "var(--va-text-muted)" }}
              >
                Chargement du détail…
              </div>
            ) : (
              <>
                <div className="flex justify-between items-start mb-4">
                  <div className="pr-4">
                    <div className="flex flex-wrap items-center gap-2 mb-2">
                      <DecisionBadge decision={detail.qualification.decision} />
                      <span
                        className="text-[10px] px-2 py-0.5 rounded-md"
                        style={{
                          background: "var(--va-surface-sunken)",
                          color:
                            GEO_STYLE[detail.qualification.geo_decision].color,
                          border: "1px solid var(--va-border)",
                        }}
                      >
                        Géographie :{" "}
                        {GEO_LABEL[detail.qualification.geo_decision]}
                      </span>
                      <span
                        className="text-[10px] px-2 py-0.5 rounded-md"
                        style={{
                          background: "var(--va-surface-sunken)",
                          color: "var(--va-text-secondary)",
                          border: "1px solid var(--va-border)",
                        }}
                      >
                        Origine : {TRIGGER_LABEL[detail.qualification.trigger]}
                      </span>
                      {!detail.is_current && (
                        <span
                          className="text-[10px] px-2 py-0.5 rounded-md"
                          style={{
                            background: "rgba(251,191,36,0.1)",
                            color: "var(--va-warning)",
                            border: "1px solid rgba(251,191,36,0.2)",
                          }}
                        >
                          Version historique
                        </span>
                      )}
                    </div>
                    <h2 className="text-lg font-bold text-white leading-tight">
                      {detail.qualification.document?.title || "Sans titre"}
                    </h2>
                    <p className="text-xs mt-1" style={{ color: "var(--va-text-muted)" }}>
                      {detail.qualification.document?.source_name ||
                        "Source inconnue"}{" "}
                      · évalué le{" "}
                      {formatDate(detail.qualification.evaluated_at)} · config v
                      {detail.qualification.config_version}
                    </p>
                  </div>
                  <button
                    onClick={() => setSelectedId(null)}
                    style={{
                      color: "var(--va-text-muted)",
                      fontSize: "1.5rem",
                      lineHeight: 1,
                    }}
                  >
                    ×
                  </button>
                </div>

                {detail.qualification.document?.article_url && (
                  <a
                    href={detail.qualification.document.article_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs block mb-4 hover:underline break-all"
                    style={{ color: "var(--va-text-secondary)" }}
                  >
                    🔗 {detail.qualification.document.article_url}
                  </a>
                )}

                {detail.qualification.document?.content_excerpt && (
                  <p
                    className="text-xs leading-relaxed mb-4"
                    style={{ color: "var(--va-text-secondary)" }}
                  >
                    {detail.qualification.document.content_excerpt}
                  </p>
                )}

                {/* Scores */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
                  {[
                    {
                      label: "Pertinence",
                      value: detail.qualification.relevance_score,
                    },
                    {
                      label: "Mots-clés",
                      value: detail.qualification.keyword_score,
                    },
                    {
                      label: "Géographie",
                      value: detail.qualification.geo_score,
                    },
                    {
                      label: "Concurrents",
                      value: detail.qualification.competitor_score,
                    },
                  ].map((score) => (
                    <div
                      key={score.label}
                      style={{
                        background: "var(--va-surface-sunken)",
                        border: "1px solid var(--va-border)",
                        borderRadius: "0.75rem",
                        padding: "0.75rem",
                      }}
                    >
                      <p
                        className="text-[10px] uppercase tracking-widest mb-1"
                        style={{ color: "var(--va-text-muted)" }}
                      >
                        {score.label}
                      </p>
                      <p
                        className="text-lg font-bold"
                        style={{ color: "var(--va-text)" }}
                      >
                        {formatScore(score.value)}
                      </p>
                    </div>
                  ))}
                </div>

                {/* Motifs */}
                <div className="mb-5">
                  <p
                    className="text-[10px] font-bold uppercase tracking-widest mb-2"
                    style={{ color: "var(--va-text-muted)" }}
                  >
                    Motifs de la décision
                  </p>
                  <div className="space-y-1.5">
                    {(Array.isArray(detail.qualification.reasons)
                      ? detail.qualification.reasons
                      : []
                    ).map((reason, index) => (
                      <div
                        key={`${reason.code}-${index}`}
                        className="flex items-start gap-2 text-xs"
                        style={{
                          background: "var(--va-surface-sunken)",
                          border: "1px solid var(--va-border)",
                          borderRadius: "0.6rem",
                          padding: "0.6rem 0.75rem",
                        }}
                      >
                        <span
                          className="mt-1 rounded-full shrink-0"
                          style={{
                            width: 6,
                            height: 6,
                            background:
                              SEVERITY_COLOR[reason.severity] || "#A19DAE",
                          }}
                        />
                        <div>
                          <span
                            className="font-semibold"
                            style={{ color: "var(--va-text)" }}
                          >
                            {reason.code}
                          </span>
                          <span style={{ color: "var(--va-text-secondary)" }}>
                            {" "}
                            — {reason.message}
                          </span>
                        </div>
                      </div>
                    ))}
                    {(!detail.qualification.reasons ||
                      detail.qualification.reasons.length === 0) && (
                      <p className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                        Aucun motif enregistré.
                      </p>
                    )}
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-4 mb-5">
                  <List
                    label="Mots-clés requis trouvés"
                    values={detail.qualification.found_required}
                  />
                  <List
                    label="Contexte trouvé"
                    values={detail.qualification.found_context}
                  />
                  <List
                    label="Termes exclus trouvés"
                    values={detail.qualification.found_excluded}
                  />
                  <List
                    label="Périmètres trouvés"
                    values={detail.qualification.found_perimeters}
                  />
                  <List
                    label="Concurrents trouvés"
                    values={detail.qualification.found_competitors}
                  />
                </div>

                {/* Historique */}
                <div className="mb-5">
                  <p
                    className="text-[10px] font-bold uppercase tracking-widest mb-2"
                    style={{ color: "var(--va-text-muted)" }}
                  >
                    Historique ({detail.history_count} version(s))
                  </p>
                  <div className="space-y-1.5">
                    {detail.history.map((entry) => (
                      <button
                        key={entry.id}
                        onClick={() => setSelectedId(entry.id)}
                        className="w-full flex items-center justify-between text-xs px-3 py-2 rounded-lg transition hover:bg-violet-500/10"
                        style={{
                          background: "var(--va-surface-sunken)",
                          border: `1px solid ${entry.id === detail.qualification.id ? "#A577FF" : "#D6CBFA"}`,
                        }}
                      >
                        <span className="flex items-center gap-2">
                          <DecisionBadge decision={entry.decision} />
                          <span style={{ color: "var(--va-text-muted)" }}>
                            {TRIGGER_LABEL[entry.trigger]}
                          </span>
                        </span>
                        <span style={{ color: "var(--va-text-muted)" }}>
                          config v{entry.config_version} ·{" "}
                          {formatDate(entry.evaluated_at)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--va-border)] pt-4">
                  <p className="text-[10px]" style={{ color: "var(--va-text-muted)" }}>
                    Décision calculée par le moteur, non modifiable : une
                    re-qualification crée une nouvelle version et déclenche
                    l’évaluation CRAAP.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Link
                      to={`/projects/${projectId}/craap`}
                      className="text-xs font-semibold px-4 py-2 rounded-xl"
                      style={{
                        background: "var(--va-surface)",
                        color: "var(--va-text-secondary)",
                        border: "1px solid var(--va-border)",
                      }}
                      data-testid="qualification-detail-craap-link"
                    >
                      Voir les évaluations CRAAP
                    </Link>
                    <button
                      onClick={() =>
                        qualifyMutation.mutate(
                          detail.qualification.processed_item_id,
                        )
                      }
                      disabled={qualifyMutation.isPending}
                      className="text-xs font-semibold px-4 py-2 rounded-xl"
                      style={{
                        background: qualifyMutation.isPending
                          ? "#D6CBFA"
                          : "var(--gradient-soft)",
                        color: qualifyMutation.isPending ? "var(--va-text-muted)" : "white",
                      }}
                    >
                      {qualifyMutation.isPending
                        ? "Re-qualification…"
                        : "Re-qualifier ce document"}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </Layout>
  );
}
