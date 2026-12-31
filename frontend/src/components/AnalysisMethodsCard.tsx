import { useQuery } from "@tanstack/react-query";
import { insightService, formatApiError } from "../services/api";

interface AnalysisMethodsResponse {
  signals: number;
  craap: {
    evaluated: number;
    mean: number | null;
    belowThreshold: number;
    max: number;
    min: number;
  };
  series: Array<{
    topic: string;
    weeks: number;
    trend: { direction: string; pValue: number | null };
    changePoints: unknown[];
    points: Array<{ date: string; value: number }>;
  }>;
}

const DIRECTION: Record<string, string> = {
  UP: "en hausse",
  DOWN: "en baisse",
  NO_MONOTONIC_TREND: "pas de tendance nette",
  INSUFFICIENT_HISTORY: "historique insuffisant",
};

function Sparkline({ points }: { points: { value: number }[] }) {
  if (points.length < 2) return null;
  const max = Math.max(...points.map((p) => p.value), 0.01);
  const line = points
    .map(
      (p, i) =>
        `${(i / (points.length - 1)) * 100},${22 - (p.value / max) * 20}`,
    )
    .join(" ");
  return (
    <svg
      viewBox="0 0 100 24"
      className="w-32 h-6"
      preserveAspectRatio="none"
      role="img"
      aria-label="Part hebdomadaire du sujet dans le corpus"
    >
      <polyline points={line} fill="none" stroke="#6D3FD9" strokeWidth="1.5" />
    </svg>
  );
}

export default function AnalysisMethodsCard({
  projectId,
}: {
  projectId: string;
}) {
  const { data, isLoading, error } = useQuery<AnalysisMethodsResponse>({
    queryKey: ["analysis-methods", projectId],
    queryFn: () =>
      insightService
        .getAnalysisMethods(projectId)
        .then((r) => r.data as AnalysisMethodsResponse),
  });
  if (error)
    return (
      <p className="text-sm" role="alert">
        {formatApiError(error, "Méthodes indisponibles.")}
      </p>
    );
  if (isLoading || !data)
    return <p className="text-sm">Calcul des méthodes d’analyse…</p>;

  return (
    <section
      className="rounded-2xl p-5 mb-6 space-y-3 text-sm"
      style={{
        background: "var(--va-surface)",
        border: "1px solid var(--va-border)",
        color: "var(--va-text)",
      }}
    >
      <h2 className="text-base font-bold">
        Comment ces résultats sont calculés
      </h2>
      <p>
        <strong>Signaux faibles :</strong> {data.signals} actif(s). Score =
        nouveauté, croissance, sources indépendantes et fréquence.
      </p>
      <p>
        <strong>Qualité CRAAP :</strong>{" "}
        {data.craap.evaluated
          ? `${data.craap.evaluated} document(s) évalué(s)${data.craap.mean === null ? "" : `, moyenne ${data.craap.mean.toFixed(1)} / ${data.craap.max}`}, ${data.craap.belowThreshold} sous le seuil de ${data.craap.min}.`
          : "aucun document évalué."}
      </p>
      <div>
        <strong>
          Tendances (Mann-Kendall, Sen) et ruptures (CUSUM), par semaine :
        </strong>
        {!data.series.length && <p>Aucun sujet à tester pour le moment.</p>}
        {data.series.map((s) => (
          <div
            key={s.topic}
            className="flex flex-wrap items-center gap-3 py-2 border-t"
            style={{ borderColor: "var(--va-border)" }}
          >
            <span className="font-semibold min-w-40">{s.topic}</span>
            <Sparkline points={s.points} />
            <span>
              {DIRECTION[s.trend.direction] ?? s.trend.direction}
              {typeof s.trend.pValue === "number" &&
                ` (p = ${s.trend.pValue.toFixed(3)})`}
              {" · "}
              {s.weeks} semaine(s) exploitable(s) · {s.changePoints.length}{" "}
              rupture(s)
            </span>
          </div>
        ))}
      </div>
      <p className="text-xs" style={{ color: "var(--va-text-muted)" }}>
        Une tendance demande au moins 8 semaines avec 5 documents. Les valeurs p
        ne sont pas corrigées pour les tests multiples.
      </p>
    </section>
  );
}
