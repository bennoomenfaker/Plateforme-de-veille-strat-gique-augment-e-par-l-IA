import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import Layout from "../../components/layout/Layout";
import { formatApiError, noiseService } from "../../services/api";

type NoiseCategory =
  | "exact_duplicates"
  | "near_duplicates"
  | "incomplete"
  | "advertisements"
  | "out_of_scope";

interface NoiseCategoryCounts {
  exact_duplicates: number;
  near_duplicates: number;
  incomplete: number;
  advertisements: number;
  out_of_scope: number;
}

interface NoiseBucket {
  plan_id: string | null;
  plan_question: string | null;
  documents_seen: number;
  raw_items: number;
  exact_duplicates: number;
  processed: { total: number; done: number; skipped: number; failed: number };
  noise: { total: number; rate: number; by_category: NoiseCategoryCounts };
  technical: {
    processing_failures: number;
    qualification_failures: number;
    rate: number;
  };
}

interface NoiseResult {
  scope: {
    project_id: string;
    plan_id: string | null;
    from: string | null;
    to: string | null;
  };
  documents_seen: number;
  raw_items: number;
  exact_duplicates: number;
  processed: { total: number; done: number; skipped: number; failed: number };
  noise: { total: number; rate: number; by_category: NoiseCategoryCounts };
  technical: {
    processing_failures: number;
    qualification_failures: number;
    rate: number;
  };
  reasons: Array<{ code: string; category: NoiseCategory | "technical"; count: number }>;
  by_plan: NoiseBucket[];
  methodology: { version: string; formula: string };
  generated_at: string;
}

const CATEGORY_META: Record<
  NoiseCategory,
  { label: string; description: string; color: string }
> = {
  exact_duplicates: {
    label: "Doublons exacts",
    description: "Même empreinte de contenu dans le projet (bloqués à la collecte).",
    color: "var(--va-text-secondary)",
  },
  near_duplicates: {
    label: "Quasi-doublons",
    description: "Titre ou contenu très similaire à un document récent du projet.",
    color: "var(--va-accent-text)",
  },
  incomplete: {
    label: "Incomplets",
    description: "Vides, réduits au titre, trop courts, navigation ou extraction échouée.",
    color: "var(--va-warning)",
  },
  advertisements: {
    label: "Publicités",
    description: "Contenu sponsorisé ou commercial détecté par des marqueurs explicites.",
    color: "#9A3412",
  },
  out_of_scope: {
    label: "Hors périmètre",
    description: "Décision EXCLUDE ou géographie hors périmètre, produite par la qualification.",
    color: "var(--va-danger)",
  },
};

const CATEGORY_ORDER: NoiseCategory[] = [
  "exact_duplicates",
  "near_duplicates",
  "incomplete",
  "advertisements",
  "out_of_scope",
];

const cardStyle: React.CSSProperties = {
  background: "var(--va-surface)",
  border: "1px solid var(--va-border)",
  borderRadius: "1rem",
  padding: "1.25rem",
};

const formatRate = (value: number) => `${(Math.round((value ?? 0) * 1000) / 10).toFixed(1)} %`;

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

export default function ProjectNoisePage() {
  const { id: projectId } = useParams<{ id: string }>();
  const [planId, setPlanId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery<NoiseResult>({
    queryKey: ["noise-stats", projectId, planId, from, to],
    queryFn: () =>
      noiseService
        .getStats(projectId!, {
          plan_id: planId || undefined,
          from: from || undefined,
          to: to || undefined,
        })
        .then((r) => r.data),
    enabled: !!projectId,
  });

  const hasFilters = !!planId || !!from || !!to;
  const isEmpty = !!data && data.documents_seen === 0;

  // Les lots proviennent des données réelles de bruit (aucun endpoint
  // projet→plans n'existe). Quand un filtre est actif, on recharge le périmètre
  // complet uniquement pour conserver la liste des lots dans le sélecteur.
  const { data: optionsData } = useQuery<NoiseResult>({
    queryKey: ["noise-plan-options", projectId],
    queryFn: () => noiseService.getStats(projectId!).then((r) => r.data),
    enabled: !!projectId && hasFilters,
  });

  const planOptions = useMemo<Array<{ id: string; label: string }>>(() => {
    const source = optionsData ?? data;
    return (source?.by_plan ?? [])
      .filter((bucket) => !!bucket.plan_id)
      .map((bucket) => ({
        id: bucket.plan_id as string,
        label:
          bucket.plan_question || `Lot ${String(bucket.plan_id).slice(0, 8)}`,
      }));
  }, [optionsData, data]);

  const technicalTotal = data
    ? data.technical.processing_failures + data.technical.qualification_failures
    : 0;

  return (
    <Layout>
      <div className="p-4 sm:p-8 max-w-6xl mx-auto">
        <div className="flex items-center gap-2 mb-6 text-xs" style={{ color: "var(--va-text-muted)" }}>
          <Link to="/projects" className="hover:text-white transition">
            Projets
          </Link>
          <span>/</span>
          <Link to={`/projects/${projectId}`} className="hover:text-white transition">
            Projet
          </Link>
          <span>/</span>
          <span style={{ color: "var(--va-text)" }}>Bruit</span>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
          <div>
            <h1 className="text-2xl font-bold text-white">Mesure du bruit</h1>
            <p className="text-sm mt-1" style={{ color: "var(--va-text-muted)" }}>
              Part des documents inutiles ou hors périmètre, calculée à partir des
              documents et journaux déjà persistés. Aucune donnée n'est estimée.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              to={`/projects/${projectId}/qualifications`}
              className="text-xs font-semibold px-3 py-2 rounded-xl"
              style={{
                background: "var(--va-surface)",
                color: "var(--va-text-secondary)",
                border: "1px solid var(--va-border)",
              }}
            >
              Voir les décisions
            </Link>
            <button
              onClick={() => refetch()}
              disabled={isFetching}
              className="text-xs font-semibold px-3 py-2 rounded-xl"
              style={{
                background: "var(--va-surface)",
                color: isFetching ? "var(--va-text-muted)" : "var(--va-text-secondary)",
                border: "1px solid var(--va-border)",
              }}
            >
              {isFetching ? "Actualisation…" : "Actualiser"}
            </button>
          </div>
        </div>

        {/* Filtres */}
        <div style={{ ...cardStyle, marginBottom: "1.5rem" }}>
          <div className="flex flex-wrap items-end gap-4">
            <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
              <span className="block mb-1">Lot de collecte</span>
              <select
                value={planId}
                onChange={(event) => setPlanId(event.target.value)}
                className="text-xs px-3 py-2 rounded-xl outline-none"
                style={{
                  background: "var(--va-surface-sunken)",
                  color: "var(--va-text)",
                  border: "1px solid var(--va-border)",
                  minWidth: "240px",
                }}
              >
                <option value="">Tous les lots</option>
                {planOptions.map((plan) => (
                  <option key={plan.id} value={plan.id}>
                    {plan.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
              <span className="block mb-1">Du</span>
              <input
                type="date"
                value={from}
                onChange={(event) => setFrom(event.target.value)}
                className="text-xs px-3 py-2 rounded-xl outline-none"
                style={{
                  background: "var(--va-surface-sunken)",
                  color: "var(--va-text)",
                  border: "1px solid var(--va-border)",
                }}
              />
            </label>

            <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
              <span className="block mb-1">Au</span>
              <input
                type="date"
                value={to}
                onChange={(event) => setTo(event.target.value)}
                className="text-xs px-3 py-2 rounded-xl outline-none"
                style={{
                  background: "var(--va-surface-sunken)",
                  color: "var(--va-text)",
                  border: "1px solid var(--va-border)",
                }}
              />
            </label>

            {hasFilters && (
              <button
                onClick={() => {
                  setPlanId("");
                  setFrom("");
                  setTo("");
                }}
                className="text-xs px-2 py-2"
                style={{ color: "var(--va-text-muted)" }}
              >
                Réinitialiser
              </button>
            )}
          </div>
        </div>

        {isLoading ? (
          <div style={{ ...cardStyle, padding: "4rem", textAlign: "center" }}>
            <p className="text-sm" style={{ color: "var(--va-text-muted)" }}>
              Calcul du bruit…
            </p>
          </div>
        ) : isError ? (
          <div style={{ ...cardStyle, padding: "4rem", textAlign: "center" }}>
            <p className="text-sm font-medium mb-2" style={{ color: "var(--va-danger)" }}>
              {formatApiError(error, "Impossible de charger les statistiques de bruit.")}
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
        ) : !data ? null : isEmpty ? (
          <div style={{ ...cardStyle, padding: "4rem", textAlign: "center" }}>
            <p className="text-4xl mb-3">📭</p>
            <p className="text-sm font-medium" style={{ color: "var(--va-text-secondary)" }}>
              {hasFilters
                ? "Aucun document sur cette période ou ce lot"
                : "Aucune donnée de bruit pour ce projet"}
            </p>
            <p className="text-xs mt-1 max-w-md mx-auto" style={{ color: "var(--va-text-muted)" }}>
              {hasFilters
                ? "Modifiez les filtres ou réinitialisez-les. Les compteurs ne sont jamais extrapolés."
                : "Collectez puis traitez un lot : les doublons, contenus incomplets, publicités et documents hors périmètre seront alors mesurés."}
            </p>
            <div className="flex flex-wrap justify-center gap-2 mt-4">
              <Link
                to={`/projects/${projectId}/raw-items`}
                className="text-xs font-semibold px-3 py-2 rounded-xl"
                style={{
                  background: "var(--va-surface-sunken)",
                  color: "var(--va-text-secondary)",
                  border: "1px solid var(--va-border)",
                }}
              >
                Voir les données brutes
              </Link>
              <Link
                to={`/projects/${projectId}/processed`}
                className="text-xs font-semibold px-3 py-2 rounded-xl"
                style={{
                  background: "var(--va-surface-sunken)",
                  color: "var(--va-text-secondary)",
                  border: "1px solid var(--va-border)",
                }}
              >
                Voir les documents traités
              </Link>
            </div>
          </div>
        ) : (
          <>
            {/* Indicateurs principaux */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
              <div style={cardStyle}>
                <p className="text-xs mb-1" style={{ color: "var(--va-text-muted)" }}>
                  Documents vus
                </p>
                <p className="text-2xl font-bold text-white">{data.documents_seen}</p>
                <p className="text-[10px] mt-1" style={{ color: "var(--va-text-muted)" }}>
                  {data.raw_items} collecté(s) + {data.exact_duplicates} doublon(s) exact(s)
                </p>
              </div>
              <div style={cardStyle}>
                <p className="text-xs mb-1" style={{ color: "var(--va-text-muted)" }}>
                  Taux de bruit
                </p>
                <p className="text-2xl font-bold" style={{ color: "var(--va-danger)" }}>
                  {formatRate(data.noise.rate)}
                </p>
                <p className="text-[10px] mt-1" style={{ color: "var(--va-text-muted)" }}>
                  {data.noise.total} document(s) bruité(s)
                </p>
              </div>
              <div style={cardStyle}>
                <p className="text-xs mb-1" style={{ color: "var(--va-text-muted)" }}>
                  Documents traités
                </p>
                <p className="text-2xl font-bold" style={{ color: "var(--va-success)" }}>
                  {data.processed.done}
                </p>
                <p className="text-[10px] mt-1" style={{ color: "var(--va-text-muted)" }}>
                  {data.processed.skipped} ignoré(s) · {data.processed.failed} échec(s)
                </p>
              </div>
              <div style={cardStyle}>
                <p className="text-xs mb-1" style={{ color: "var(--va-text-muted)" }}>
                  Erreurs techniques
                </p>
                <p className="text-2xl font-bold" style={{ color: "var(--va-warning)" }}>
                  {technicalTotal}
                </p>
                <p className="text-[10px] mt-1" style={{ color: "var(--va-text-muted)" }}>
                  Exclues du taux de bruit
                </p>
              </div>
            </div>

            {/* Catégories */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 mb-6">
              {CATEGORY_ORDER.map((category) => {
                const meta = CATEGORY_META[category];
                const count = data.noise.by_category[category];
                return (
                  <div key={category} style={{ ...cardStyle, padding: "1rem" }}>
                    <div className="flex items-center gap-2 mb-1">
                      <span
                        className="rounded-full shrink-0"
                        style={{ width: 8, height: 8, background: meta.color }}
                      />
                      <p className="text-xs font-semibold" style={{ color: "var(--va-text)" }}>
                        {meta.label}
                      </p>
                    </div>
                    <p className="text-xl font-bold" style={{ color: meta.color }}>
                      {count}
                    </p>
                    <p className="text-[10px] mt-1 leading-relaxed" style={{ color: "var(--va-text-muted)" }}>
                      {meta.description}
                    </p>
                  </div>
                );
              })}
            </div>

            {/* Motifs */}
            <div style={{ ...cardStyle, marginBottom: "1.5rem" }}>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-bold text-white">Motifs de bruit</h2>
                <span className="text-[10px]" style={{ color: "var(--va-text-muted)" }}>
                  Un document peut cumuler plusieurs motifs
                </span>
              </div>
              {data.reasons.length === 0 ? (
                <p className="text-xs py-4" style={{ color: "var(--va-text-muted)" }}>
                  Aucun motif enregistré sur ce périmètre.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr style={{ color: "var(--va-text-muted)" }}>
                        <th className="text-left font-semibold py-2 pr-4">Motif</th>
                        <th className="text-left font-semibold py-2 pr-4">Catégorie</th>
                        <th className="text-right font-semibold py-2">Occurrences</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.reasons.map((reason) => {
                        const meta =
                          reason.category === "technical"
                            ? { label: "Technique", color: "var(--va-warning)" }
                            : {
                                label: CATEGORY_META[reason.category].label,
                                color: CATEGORY_META[reason.category].color,
                              };
                        return (
                          <tr key={`${reason.category}-${reason.code}`} style={{ borderTop: "1px solid var(--va-border)" }}>
                            <td className="py-2 pr-4 font-mono" style={{ color: "var(--va-text)" }}>
                              {reason.code}
                            </td>
                            <td className="py-2 pr-4">
                              <span className="inline-flex items-center gap-1.5">
                                <span
                                  className="rounded-full"
                                  style={{ width: 6, height: 6, background: meta.color }}
                                />
                                <span style={{ color: "var(--va-text-secondary)" }}>{meta.label}</span>
                              </span>
                            </td>
                            <td className="py-2 text-right font-semibold" style={{ color: "var(--va-text)" }}>
                              {reason.count}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Par lot */}
            <div style={{ ...cardStyle, marginBottom: "1.5rem" }}>
              <h2 className="text-sm font-bold text-white mb-3">Par lot de collecte</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr style={{ color: "var(--va-text-muted)" }}>
                      <th className="text-left font-semibold py-2 pr-4">Lot</th>
                      <th className="text-right font-semibold py-2 pr-3">Vus</th>
                      <th className="text-right font-semibold py-2 pr-3">Bruit</th>
                      <th className="text-right font-semibold py-2 pr-3">Taux</th>
                      <th className="text-right font-semibold py-2 pr-3">Traités</th>
                      <th className="text-right font-semibold py-2">Erreurs</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.by_plan.map((bucket) => (
                      <tr
                        key={bucket.plan_id ?? "unassigned"}
                        style={{ borderTop: "1px solid var(--va-border)" }}
                      >
                        <td className="py-2.5 pr-4" style={{ color: "var(--va-text)" }}>
                          {bucket.plan_question || "Sans lot"}
                        </td>
                        <td className="py-2.5 pr-3 text-right" style={{ color: "var(--va-text-secondary)" }}>
                          {bucket.documents_seen}
                        </td>
                        <td className="py-2.5 pr-3 text-right" style={{ color: "var(--va-danger)" }}>
                          {bucket.noise.total}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-semibold" style={{ color: "var(--va-text)" }}>
                          {formatRate(bucket.noise.rate)}
                        </td>
                        <td className="py-2.5 pr-3 text-right" style={{ color: "var(--va-success)" }}>
                          {bucket.processed.done}
                        </td>
                        <td className="py-2.5 text-right" style={{ color: "var(--va-warning)" }}>
                          {bucket.technical.processing_failures +
                            bucket.technical.qualification_failures}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Méthode */}
            <div
              className="text-[11px] leading-relaxed"
              style={{
                background: "var(--va-surface-sunken)",
                border: "1px solid var(--va-border)",
                borderRadius: "0.75rem",
                padding: "0.9rem 1rem",
                color: "var(--va-text-muted)",
              }}
            >
              <p className="font-semibold mb-1" style={{ color: "var(--va-text-secondary)" }}>
                Formule et méthode ({data.methodology.version})
              </p>
              <p>{data.methodology.formula}</p>
              <p className="mt-1">
                Les erreurs techniques (traitement ou qualification en échec) sont
                comptées séparément et n'entrent pas dans le taux de bruit. Les
                doublons exacts proviennent des journaux de collecte ; les autres
                catégories des métadonnées des documents traités.
              </p>
              <p className="mt-1">
                Généré le {formatDate(data.generated_at)} · périmètre :{" "}
                {data.scope.plan_id ? "un lot" : "tous les lots"}
                {data.scope.from ? ` · depuis le ${data.scope.from.slice(0, 10)}` : ""}
                {data.scope.to ? ` · jusqu'au ${data.scope.to.slice(0, 10)}` : ""}
              </p>
            </div>
          </>
        )}
      </div>
    </Layout>
  );
}
