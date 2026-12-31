import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Layout from "../../components/layout/Layout";
import {
  formatApiError,
  sourceRegistryService,
} from "../../services/api";

type Grade = "A" | "B" | "C" | "D" | "E" | "UNKNOWN";

interface SourceHistory {
  id: string;
  version: number;
  reliability_grade: string;
  reliability_score: number;
  justification: string;
  changed_by: string | null;
  created_at: string;
}

interface SourceRegistryRow {
  id: string;
  domain: string;
  name: string;
  category: string;
  reliability_grade: Grade;
  reliability_score: number;
  authority: string | null;
  expertise: string | null;
  justification: string;
  is_official: boolean;
  version: number;
  last_evaluated_at: string;
  created_at: string;
  updated_at: string;
  history?: SourceHistory[];
}

interface SourceOverride {
  id: string;
  project_id: string;
  source_registry_id: string;
  reliability_grade: string | null;
  reliability_score: number | null;
  justification: string | null;
  created_at: string;
  updated_at: string;
}

interface AdmiraltyRow { id: string; source_name: string; reliability: string; credibility: number; rationale: string; evaluated_at: string }

const GRADE_META: Record<string, { label: string; color: string; description: string }> = {
  A: { label: "A", color: "var(--va-success)", description: "Source de référence, très fiable" },
  B: { label: "B", color: "var(--va-text-secondary)", description: "Source fiable, reconnue" },
  C: { label: "C", color: "var(--va-warning)", description: "Fiabilité moyenne, à recouper" },
  D: { label: "D", color: "#9A3412", description: "Fiabilité limitée" },
  E: { label: "E", color: "var(--va-danger)", description: "Fiabilité faible" },
  UNKNOWN: { label: "?", color: "var(--va-text-muted)", description: "Aucune évaluation fiable" },
};

const CATEGORY_LABEL: Record<string, string> = {
  MEDIA: "Média",
  OFFICIAL: "Officiel",
  INSTITUTION: "Institution",
  COMPANY: "Entreprise",
  ACADEMIC: "Académique",
  BLOG: "Blog",
  AGGREGATOR: "Agrégateur",
  OTHER: "Autre",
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
  });
};

function GradeBadge({ grade, large = false }: { grade: string; large?: boolean }) {
  const meta = GRADE_META[grade] ?? GRADE_META.UNKNOWN;
  return (
    <span
      className={`font-bold rounded-lg inline-flex items-center justify-center ${
        large ? "text-xl px-3 py-1" : "text-xs px-2 py-0.5"
      }`}
      style={{
        color: meta.color,
        background: `${meta.color}1a`,
        border: `1px solid ${meta.color}40`,
      }}
      title={meta.description}
    >
      {meta.label}
    </span>
  );
}

export default function ProjectSourceReliabilityPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const queryClient = useQueryClient();

  const [gradeFilter, setGradeFilter] = useState<"" | Grade>("");
  const [search, setSearch] = useState("");
  const [selectedDomain, setSelectedDomain] = useState<string | null>(null);
  const [lookupInput, setLookupInput] = useState("");
  const [lookupDomain, setLookupDomain] = useState("");
  const [overrideGrade, setOverrideGrade] = useState<string>("");
  const [overrideJustification, setOverrideJustification] = useState("");
  const [admiraltyGrade, setAdmiraltyGrade] = useState("C");
  const [admiraltyCredibility, setAdmiraltyCredibility] = useState(3);
  const [admiraltyRationale, setAdmiraltyRationale] = useState("");
  const [notification, setNotification] = useState<{ type: "success" | "error"; msg: string } | null>(
    null,
  );

  const notify = (type: "success" | "error", msg: string) => {
    setNotification({ type, msg });
    window.setTimeout(() => setNotification(null), 6000);
  };

  const { data: sources, isLoading, isError, error, refetch } = useQuery<SourceRegistryRow[]>({
    queryKey: ["source-registry"],
    queryFn: () => sourceRegistryService.list().then((r) => r.data),
  });

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (sources ?? []).filter((source) => {
      if (gradeFilter && source.reliability_grade !== gradeFilter) return false;
      if (!term) return true;
      return (
        source.domain.toLowerCase().includes(term) ||
        source.name.toLowerCase().includes(term)
      );
    });
  }, [sources, gradeFilter, search]);

  const { data: detail, isLoading: detailLoading } = useQuery<SourceRegistryRow>({
    queryKey: ["source-registry-detail", selectedDomain],
    queryFn: () =>
      sourceRegistryService.getByDomain(selectedDomain!).then((r) => r.data),
    enabled: !!selectedDomain,
  });

  const { data: override } = useQuery<SourceOverride | null>({
    queryKey: ["source-override", projectId, selectedDomain],
    queryFn: () =>
      sourceRegistryService
        .getOverride(projectId!, selectedDomain!)
        .then((r) => r.data)
        .catch((err) => {
          if (err?.response?.status === 404) return null;
          throw err;
        }),
    enabled: !!projectId && !!selectedDomain,
  });
  const { data: admiralties = [] } = useQuery<AdmiraltyRow[]>({
    queryKey: ["admiralty-sources", projectId],
    queryFn: () => sourceRegistryService.listAdmiralty(projectId!).then((r) => r.data),
    enabled: !!projectId,
  });
  const currentAdmiralty = admiralties.find((row) => row.source_name === selectedDomain);
  const admiralityMutation = useMutation({
    mutationFn: () => sourceRegistryService.evaluateAdmiralty(projectId!, {
      sourceName: selectedDomain!, reliability: admiraltyGrade, credibility: admiraltyCredibility, rationale: admiraltyRationale.trim(),
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admiralty-sources", projectId] });
      setAdmiraltyRationale("");
      notify("success", "Évaluation Amirauté enregistrée pour ce projet.");
    },
    onError: (err) => notify("error", formatApiError(err, "Impossible d’enregistrer l’évaluation Amirauté.")),
  });

  const { data: lookedUp, isFetching: lookupLoading, error: lookupError } = useQuery<
    SourceRegistryRow | null
  >({
    queryKey: ["source-registry-lookup", lookupDomain],
    queryFn: () =>
      sourceRegistryService
        .getByDomain(lookupDomain)
        .then((r) => r.data)
        .catch((err) => {
          if (err?.response?.status === 404) return null;
          throw err;
        }),
    enabled: !!lookupDomain,
  });

  const overrideMutation = useMutation({
    mutationFn: () =>
      sourceRegistryService.setOverride(projectId!, selectedDomain!, {
        reliability_grade: overrideGrade || undefined,
        justification: overrideJustification.trim(),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["source-override", projectId, selectedDomain],
      });
      setOverrideJustification("");
      notify("success", "Dérogation du projet enregistrée.");
    },
    onError: (err) =>
      notify("error", formatApiError(err, "Impossible d'enregistrer la dérogation.")),
  });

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

        <div className="flex items-center gap-2 mb-6 text-xs" style={{ color: "var(--va-text-muted)" }}>
          <Link to="/projects" className="hover:text-white transition">
            Projets
          </Link>
          <span>/</span>
          <Link to={`/projects/${projectId}`} className="hover:text-white transition">
            Projet
          </Link>
          <span>/</span>
          <span style={{ color: "var(--va-text)" }}>Fiabilité des sources</span>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
          <div>
            <h1 className="text-2xl font-bold text-white">Fiabilité des sources</h1>
            <p className="text-sm mt-1 max-w-2xl" style={{ color: "var(--va-text-muted)" }}>
              Registre global A–E utilisé pour pondérer les preuves. Une source
              absente du registre reste <strong style={{ color: "var(--va-text-secondary)" }}>UNKNOWN</strong>{" "}
              (0,5) : aucune note n'est inventée, et une dérogation de projet ne
              modifie jamais le registre global.
            </p>
          </div>
          <Link
            to={`/projects/${projectId}/insights`}
            className="text-xs font-semibold px-3 py-2 rounded-xl"
            style={{
              background: "var(--va-surface)",
              color: "var(--va-text-secondary)",
              border: "1px solid var(--va-border)",
            }}
          >
            Voir les preuves
          </Link>
        </div>

        {/* Vérification d'un domaine (UNKNOWN explicite) */}
        <div style={{ ...cardStyle, marginBottom: "1.5rem" }}>
          <p className="text-xs font-semibold mb-2" style={{ color: "var(--va-text)" }}>
            Vérifier un domaine
          </p>
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              setLookupDomain(lookupInput.trim());
            }}
          >
            <input
              value={lookupInput}
              onChange={(event) => setLookupInput(event.target.value)}
              placeholder="ex. lemonde.fr ou https://www.lemonde.fr/article…"
              className="text-xs px-3 py-2 rounded-xl outline-none flex-1"
              style={{
                background: "var(--va-surface-sunken)",
                color: "var(--va-text)",
                border: "1px solid var(--va-border)",
                minWidth: "240px",
              }}
            />
            <button
              type="submit"
              disabled={!lookupInput.trim() || lookupLoading}
              className="text-xs font-semibold px-3 py-2 rounded-xl"
              style={{
                background: "var(--va-border)",
                color: lookupInput.trim() ? "var(--va-text-secondary)" : "var(--va-text-muted)",
                border: "1px solid var(--va-border-strong)",
              }}
            >
              {lookupLoading ? "Recherche…" : "Vérifier"}
            </button>
          </form>

          {lookupDomain && !lookupLoading && lookupError && (
            <p className="text-xs mt-3" style={{ color: "var(--va-danger)" }}>
              {formatApiError(lookupError, "Impossible de vérifier ce domaine.")}
            </p>
          )}
          {lookupDomain && !lookupLoading && !lookupError && lookedUp === null && (
            <div className="flex items-center gap-3 mt-3 text-xs" style={{ color: "var(--va-text-secondary)" }}>
              <GradeBadge grade="UNKNOWN" />
              <span>
                <strong style={{ color: "var(--va-text)" }}>{lookupDomain}</strong> — aucune
                évaluation dans le registre. La pondération reste UNKNOWN (0,5), sans
                note implicite.
              </span>
            </div>
          )}
          {lookupDomain && !lookupLoading && lookedUp && (
            <button
              onClick={() => setSelectedDomain(lookedUp.domain)}
              className="flex items-center gap-3 mt-3 text-xs text-left hover:underline"
              style={{ color: "var(--va-text-secondary)" }}
            >
              <GradeBadge grade={lookedUp.reliability_grade} />
              <span>
                <strong style={{ color: "var(--va-text)" }}>{lookedUp.name}</strong> (
                {lookedUp.domain}) · {CATEGORY_LABEL[lookedUp.category] ?? lookedUp.category} ·
                version {lookedUp.version}
              </span>
            </button>
          )}
        </div>

        {/* Filtres */}
        <div style={{ ...cardStyle, marginBottom: "1.5rem" }}>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex flex-wrap gap-1.5">
              <button
                onClick={() => setGradeFilter("")}
                className="text-xs font-semibold px-3 py-1.5 rounded-xl"
                style={
                  gradeFilter === ""
                    ? { background: "var(--gradient-soft)", color: "white" }
                    : { background: "var(--va-surface-sunken)", color: "var(--va-text-muted)", border: "1px solid var(--va-border)" }
                }
              >
                Toutes
              </button>
              {(["A", "B", "C", "D", "E", "UNKNOWN"] as Grade[]).map((grade) => (
                <button
                  key={grade}
                  onClick={() => setGradeFilter(grade)}
                  className="text-xs font-semibold px-3 py-1.5 rounded-xl"
                  style={
                    gradeFilter === grade
                      ? {
                          background: `${GRADE_META[grade].color}1a`,
                          color: GRADE_META[grade].color,
                          border: `1px solid ${GRADE_META[grade].color}40`,
                        }
                      : { background: "var(--va-surface-sunken)", color: "var(--va-text-muted)", border: "1px solid var(--va-border)" }
                  }
                >
                  {GRADE_META[grade].label}
                </button>
              ))}
            </div>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Rechercher un domaine ou un nom…"
              className="text-xs px-3 py-2 rounded-xl outline-none ml-auto"
              style={{
                background: "var(--va-surface-sunken)",
                color: "var(--va-text)",
                border: "1px solid var(--va-border)",
                minWidth: "240px",
              }}
            />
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
            <div className="py-16 text-center text-sm" style={{ color: "var(--va-text-muted)" }}>
              Chargement du registre…
            </div>
          ) : isError ? (
            <div className="py-16 text-center">
              <p className="text-sm font-medium mb-2" style={{ color: "var(--va-danger)" }}>
                {formatApiError(error, "Impossible de charger le registre des sources.")}
              </p>
              <button
                onClick={() => refetch()}
                className="text-xs px-3 py-1.5 rounded-lg"
                style={{ background: "var(--va-surface-sunken)", color: "var(--va-text-secondary)", border: "1px solid var(--va-border)" }}
              >
                Réessayer
              </button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-16 text-center">
              <p className="text-4xl mb-3">📚</p>
              <p className="text-sm font-medium" style={{ color: "var(--va-text-secondary)" }}>
                {sources && sources.length > 0
                  ? "Aucune source ne correspond aux filtres"
                  : "Le registre est vide"}
              </p>
              <p className="text-xs mt-1" style={{ color: "var(--va-text-muted)" }}>
                {sources && sources.length > 0
                  ? "Modifiez la recherche ou la note."
                  : "Les sources non évaluées restent UNKNOWN (0,5) ; aucune note n'est simulée par l'interface."}
              </p>
            </div>
          ) : (
            <>
              <div
                className="grid px-5 py-3 text-[10px] font-bold uppercase tracking-widest"
                style={{
                  gridTemplateColumns: "60px 1fr 130px 110px 90px",
                  color: "var(--va-text-muted)",
                  borderBottom: "1px solid var(--va-border)",
                  background: "var(--va-surface-sunken)",
                }}
              >
                <span>Note</span>
                <span>Source</span>
                <span>Catégorie</span>
                <span>Évaluée le</span>
                <span>Version</span>
              </div>
              {filtered.map((source) => (
                <button
                  key={source.id}
                  onClick={() => {
                    setSelectedDomain(source.domain);
                    setOverrideGrade(source.reliability_grade);
                    setOverrideJustification("");
                    setAdmiraltyGrade(admiralties.find((row) => row.source_name === source.domain)?.reliability ?? "C");
                    setAdmiraltyCredibility(admiralties.find((row) => row.source_name === source.domain)?.credibility ?? 3);
                    setAdmiraltyRationale("");
                  }}
                  className="w-full grid px-5 py-4 items-center text-left hover:bg-violet-500/10 transition"
                  style={{
                    gridTemplateColumns: "60px 1fr 130px 110px 90px",
                    borderBottom: "1px solid var(--va-border)",
                  }}
                >
                  <GradeBadge grade={source.reliability_grade} />
                  <div className="min-w-0 pr-4">
                    <p className="text-sm font-semibold text-white truncate">
                      {source.name}
                      {source.is_official && (
                        <span
                          className="ml-2 text-[10px] px-1.5 py-0.5 rounded"
                          style={{
                            background: "rgba(165,119,255,0.12)",
                            color: "var(--va-text-secondary)",
                            border: "1px solid rgba(165,119,255,0.25)",
                          }}
                        >
                          officielle
                        </span>
                      )}
                    </p>
                    <p className="text-xs truncate" style={{ color: "var(--va-text-muted)" }}>
                      {source.domain}
                    </p>
                  </div>
                  <span className="text-xs" style={{ color: "var(--va-text-secondary)" }}>
                    {CATEGORY_LABEL[source.category] ?? source.category}
                  </span>
                  <span className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                    {formatDate(source.last_evaluated_at)}
                  </span>
                  <span className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                    v{source.version}
                  </span>
                </button>
              ))}
            </>
          )}
        </div>

        <p className="text-[11px] mt-3" style={{ color: "var(--va-text-muted)" }}>
          {filtered.length} source(s) affichée(s) sur {sources?.length ?? 0}. Le
          registre est global ; les dérogations sont propres à ce projet.
        </p>
      </div>

      {/* Détail */}
      {selectedDomain && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(0,0,0,0.8)" }}
          onClick={() => setSelectedDomain(null)}
        >
          <div
            onClick={(event) => event.stopPropagation()}
            style={{
              background: "var(--va-surface)",
              border: "1px solid var(--va-border)",
              borderRadius: "1.25rem",
              maxWidth: "760px",
              width: "100%",
              maxHeight: "88vh",
              overflow: "auto",
              padding: "2rem",
            }}
          >
            {detailLoading || !detail ? (
              <div className="py-16 text-center text-sm" style={{ color: "var(--va-text-muted)" }}>
                Chargement de la source…
              </div>
            ) : (
              <>
                <div className="flex justify-between items-start mb-4">
                  <div className="pr-4">
                    <div className="flex items-center gap-2 mb-2">
                      <GradeBadge grade={detail.reliability_grade} large />
                      <span className="text-[10px]" style={{ color: "var(--va-text-muted)" }}>
                        score {detail.reliability_score} · version {detail.version}
                      </span>
                    </div>
                    <h2 className="text-lg font-bold text-white">{detail.name}</h2>
                    <p className="text-xs mt-1" style={{ color: "var(--va-text-muted)" }}>
                      {detail.domain} · {CATEGORY_LABEL[detail.category] ?? detail.category}
                      {detail.is_official ? " · source officielle" : ""}
                    </p>
                  </div>
                  <button
                    onClick={() => setSelectedDomain(null)}
                    style={{ color: "var(--va-text-muted)", fontSize: "1.5rem", lineHeight: 1 }}
                  >
                    ×
                  </button>
                </div>

                <div
                  style={{
                    background: "var(--va-surface-sunken)",
                    border: "1px solid var(--va-border)",
                    borderRadius: "0.75rem",
                    padding: "0.9rem 1rem",
                    marginBottom: "1rem",
                  }}
                >
                  <p className="text-[10px] font-bold uppercase tracking-widest mb-1" style={{ color: "var(--va-text-muted)" }}>
                    Justification de la note
                  </p>
                  <p className="text-xs leading-relaxed" style={{ color: "var(--va-text)" }}>
                    {detail.justification}
                  </p>
                  {detail.authority && (
                    <p className="text-xs mt-2" style={{ color: "var(--va-text-secondary)" }}>
                      <strong>Autorité :</strong> {detail.authority}
                    </p>
                  )}
                  {detail.expertise && (
                    <p className="text-xs mt-1" style={{ color: "var(--va-text-secondary)" }}>
                      <strong>Expertise :</strong> {detail.expertise}
                    </p>
                  )}
                  <p className="text-[10px] mt-2" style={{ color: "var(--va-text-muted)" }}>
                    Dernière évaluation : {formatDate(detail.last_evaluated_at)}
                  </p>
                </div>

                {/* Dérogation projet */}
                <div
                  style={{
                    background: "var(--va-surface-sunken)",
                    border: "1px solid var(--va-border)",
                    borderRadius: "0.75rem",
                    padding: "0.9rem 1rem",
                    marginBottom: "1rem",
                  }}
                >
                  <p className="text-[10px] font-bold uppercase tracking-widest mb-2" style={{ color: "var(--va-text-muted)" }}>
                    Dérogation de ce projet
                  </p>
                  {override ? (
                    <p className="text-xs mb-2" style={{ color: "var(--va-text)" }}>
                      Note projet : <strong>{override.reliability_grade ?? "héritée"}</strong>
                      {override.reliability_score !== null
                        ? ` · score ${override.reliability_score}`
                        : ""}
                      {" — "}
                      {override.justification || "sans justification"}
                    </p>
                  ) : (
                    <p className="text-xs mb-2" style={{ color: "var(--va-text-muted)" }}>
                      Aucune dérogation : la note globale s'applique.
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={overrideGrade}
                      onChange={(event) => setOverrideGrade(event.target.value)}
                      className="text-xs px-2 py-1.5 rounded-lg"
                      style={{
                        background: "var(--va-surface)",
                        color: "var(--va-text)",
                        border: "1px solid var(--va-border)",
                      }}
                    >
                      {(["A", "B", "C", "D", "E"] as const).map((grade) => (
                        <option key={grade} value={grade}>
                          {grade}
                        </option>
                      ))}
                    </select>
                    <input
                      value={overrideJustification}
                      onChange={(event) => setOverrideJustification(event.target.value)}
                      placeholder="Justification (20 caractères min.)"
                      className="text-xs px-2 py-1.5 rounded-lg outline-none flex-1"
                      style={{
                        background: "var(--va-surface)",
                        color: "var(--va-text)",
                        border: "1px solid var(--va-border)",
                        minWidth: "220px",
                      }}
                    />
                    <button
                      onClick={() => overrideMutation.mutate()}
                      disabled={
                        overrideMutation.isPending || overrideJustification.trim().length < 20
                      }
                      className="text-xs font-semibold px-3 py-1.5 rounded-lg"
                      style={{
                        background:
                          overrideJustification.trim().length >= 20
                            ? "var(--gradient-soft)"
                            : "#D6CBFA",
                        color:
                          overrideJustification.trim().length >= 20 ? "white" : "var(--va-text-muted)",
                      }}
                    >
                      {overrideMutation.isPending ? "Enregistrement…" : "Déroger"}
                    </button>
                  </div>
                  <p className="text-[10px] mt-1" style={{ color: "var(--va-text-muted)" }}>
                    La dérogation est stockée pour ce projet uniquement ; le registre
                    global n'est pas modifié.
                  </p>
                </div>

                {/* Historique */}
                <div className="mt-4 rounded-xl p-4" style={{ background: "var(--va-surface-sunken)", border: "1px solid var(--va-border)" }}>
                  <p className="text-[10px] font-bold uppercase tracking-widest mb-2" style={{ color: "var(--va-text-muted)" }}>Amirauté OSINT · évaluation propre au projet</p>
                  {currentAdmiralty && <p className="text-xs mb-2" style={{ color: "var(--va-text)" }}>Enregistré : <strong>{currentAdmiralty.reliability} × {currentAdmiralty.credibility}</strong> · {currentAdmiralty.rationale}</p>}
                  <p className="text-[11px] mb-2" style={{ color: "var(--va-text-muted)" }}>Notez séparément la fiabilité habituelle de la source (A–F) et la crédibilité de l’information examinée (1–6). Le score composite est fiabilité × crédibilité.</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className="text-[11px]" style={{ color: "#3D3558" }}>Fiabilité de la source
                      <select value={admiraltyGrade} onChange={(event) => setAdmiraltyGrade(event.target.value)} className="block w-full mt-1 text-xs px-2 py-2 rounded-lg" style={{ background: "var(--va-surface)", color: "var(--va-text)", border: "1px solid var(--va-border)" }}>{["A", "B", "C", "D", "E", "F"].map((grade) => <option key={grade} value={grade}>{grade}</option>)}</select>
                    </label>
                    <label className="text-[11px]" style={{ color: "#3D3558" }}>Crédibilité de l’information
                      <select value={admiraltyCredibility} onChange={(event) => setAdmiraltyCredibility(Number(event.target.value))} className="block w-full mt-1 text-xs px-2 py-2 rounded-lg" style={{ background: "var(--va-surface)", color: "var(--va-text)", border: "1px solid var(--va-border)" }}>{[1, 2, 3, 4, 5, 6].map((value) => <option key={value} value={value}>{value}</option>)}</select>
                    </label>
                  </div>
                  <textarea value={admiraltyRationale} onChange={(event) => setAdmiraltyRationale(event.target.value)} placeholder="Justification (10 caractères minimum)" className="w-full mt-2 text-xs px-3 py-2 rounded-lg" rows={2} style={{ background: "var(--va-surface)", color: "var(--va-text)", border: "1px solid var(--va-border)" }} />
                  <button type="button" onClick={() => admiralityMutation.mutate()} disabled={admiralityMutation.isPending || admiraltyRationale.trim().length < 10} className="mt-2 text-xs font-semibold px-3 py-2 rounded-lg disabled:opacity-50" style={{ background: "#6D3FD9", color: "#FFFFFF" }}>{admiralityMutation.isPending ? "Enregistrement…" : `Enregistrer · score ${({ A: 1, B: 0.8, C: 0.6, D: 0.4, E: 0.2, F: 0 } as Record<string, number>)[admiraltyGrade] * ((admiraltyCredibility - 1) / 5)}`}</button>
                  <p className="text-[10px] mt-2" style={{ color: "var(--va-text-muted)" }}>La confirmation stratégique exige deux domaines indépendants notés, chacun avec un score composite ≥ 0,48, et une preuve primaire vérifiée.</p>
                </div>

                {/* Historique */}
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-widest mb-2" style={{ color: "var(--va-text-muted)" }}>
                    Historique des notes ({detail.history?.length ?? 0} version(s))
                  </p>
                  <div className="space-y-1.5">
                    {(detail.history ?? []).map((entry) => (
                      <div
                        key={entry.id}
                        className="flex items-start justify-between gap-3 text-xs px-3 py-2 rounded-lg"
                        style={{ background: "var(--va-surface-sunken)", border: "1px solid var(--va-border)" }}
                      >
                        <div className="flex items-center gap-2">
                          <GradeBadge grade={entry.reliability_grade} />
                          <span style={{ color: "var(--va-text-secondary)" }}>{entry.justification}</span>
                        </div>
                        <span className="whitespace-nowrap" style={{ color: "var(--va-text-muted)" }}>
                          v{entry.version} · {formatDate(entry.created_at)}
                        </span>
                      </div>
                    ))}
                    {(detail.history?.length ?? 0) === 0 && (
                      <p className="text-xs" style={{ color: "var(--va-text-muted)" }}>
                        Aucun historique enregistré.
                      </p>
                    )}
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
