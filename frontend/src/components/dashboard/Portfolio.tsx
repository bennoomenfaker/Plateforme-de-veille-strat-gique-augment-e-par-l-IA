import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import api from "../../services/api";

interface PortfolioData {
  totals: {
    projects: number; new_this_month: number; documents: number; n8n: number;
    signals: number; signals_to_check: number; pending_decisions: number; high_risks: number;
  };
  projects: { id: string; name: string; description: string | null; stage: number; documents: number; risks: number }[];
  signals: { id: string; project_id: string; entity_name: string; score: number; mention_count: number; last_seen_at: string; explanation: string }[];
  recommendation: { id: string; project_id: string; title: string; proposed_action: string } | null;
}

const STAGES = ["Cadrage", "Collecte", "Traitement", "Analyse", "Décision"];
const card = { background: "var(--va-surface)", border: "1px solid var(--va-border)", color: "var(--va-text)" };
const muted = { color: "var(--va-text-muted)" };

function exportCsv(data: PortfolioData) {
  // Neutralise les formules de tableur.
  const cell = (v: unknown) => {
    const s = String(v ?? "");
    return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
  };
  const rows = [["Projet", "Étape", "Documents", "Risques"], ...data.projects.map((p) => [p.name, STAGES[p.stage - 1], p.documents, p.risks])];
  const url = URL.createObjectURL(new Blob(["\uFEFF" + rows.map((r) => r.map(cell).join(";")).join("\r\n")], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "synthese-projets.csv";
  a.click();
  URL.revokeObjectURL(url);
}

export default function Portfolio() {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["portfolio"],
    queryFn: async () => (await api.get<PortfolioData>("/projects/portfolio")).data,
  });
  if (isLoading) return <p role="status" className="text-sm" style={muted}>Chargement de vos projets…</p>;
  if (isError || !data)
    return (
      <div role="alert" className="rounded-xl p-4" style={card}>
        La synthèse n’a pas pu être chargée.{" "}
        <button className="underline" onClick={() => refetch()}>Réessayer</button>
      </div>
    );
  const t = data.totals;
  const figures = [
    ["Projets", t.projects, `${t.new_this_month} créé(s) ce mois`],
    ["Documents collectés", t.documents, `${t.n8n} reçu(s) via n8n`],
    ["Signaux faibles", t.signals, `${t.signals_to_check} à vérifier`],
    ["Décisions en attente", t.pending_decisions, `${t.high_risks} risque(s) élevé(s) au total`],
  ] as const;
  const nameOf = (id: string) => data.projects.find((p) => p.id === id)?.name ?? "Projet";

  return (
    <div className="space-y-6">
      {/* Un seul bandeau de chiffres, séparés par des filets. */}
      <dl className="grid grid-cols-2 lg:grid-cols-4 rounded-2xl overflow-hidden" style={card}>
        {figures.map(([label, value, note]) => (
          <div key={label} className="p-4 sm:p-5 border-r border-b lg:border-b-0" style={{ borderColor: "var(--va-border)" }}>
            <dt className="text-sm" style={muted}>{label}</dt>
            <dd className="text-3xl font-semibold tabular my-1">{value}</dd>
            <dd className="text-sm" style={muted}>{note}</dd>
          </div>
        ))}
      </dl>

      <div className="grid xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-6 items-start">
        <section aria-labelledby="projects-title" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="projects-title" className="text-lg font-semibold">Projets de veille</h2>
            <div className="flex gap-4 text-sm font-semibold" style={{ color: "var(--va-accent-text)" }}>
              {data.projects.length > 0 && <button onClick={() => exportCsv(data)}>Exporter la synthèse</button>}
              <Link to="/projects">Voir tous les projets</Link>
            </div>
          </div>
          {!data.projects.length && (
            <p className="rounded-xl p-4" style={card}>
              Aucun projet pour l’instant. <Link className="underline" to="/projects/new">Créez le premier.</Link>
            </p>
          )}
          {data.projects.slice(0, 6).map((p) => (
            <Link key={p.id} to={p.stage > 1 ? `/projects/${p.id}/cockpit` : `/projects/${p.id}`} className="block rounded-2xl p-4 sm:p-5" style={card}>
              <h3 className="font-semibold text-base break-words">{p.name}</h3>
              {p.description && <p className="text-sm line-clamp-2 mt-1" style={muted}>{p.description}</p>}
              <ol className="grid grid-cols-5 gap-1 mt-4" aria-label={`Étape ${p.stage} sur 5 : ${STAGES[p.stage - 1]}`}>
                {STAGES.map((s, i) => (
                  <li key={s}>
                    <span className="block h-1.5 rounded-full" style={{ background: i < p.stage ? "var(--va-accent)" : "var(--va-border)" }} />
                    <span className={`block text-xs mt-1 ${i === p.stage - 1 ? "font-semibold" : "hidden sm:block"}`} style={i === p.stage - 1 ? undefined : muted}>{s}</span>
                  </li>
                ))}
              </ol>
              <p className="text-sm mt-3 tabular" style={muted}>{p.documents} document(s), {p.risks} risque(s)</p>
            </Link>
          ))}
        </section>

        <section aria-labelledby="signals-title" className="rounded-2xl p-4 sm:p-5 space-y-4" style={card}>
          <h2 id="signals-title" className="text-lg font-semibold">Alertes et signaux</h2>
          {!data.signals.length && <p className="text-sm" style={muted}>Aucun signal. Lancez l’analyse d’un projet pour en détecter.</p>}
          {data.signals.map((s) => (
            <Link key={s.id} to={`/projects/${s.project_id}/guided`} className="block border-b pb-3" style={{ borderColor: "var(--va-border)" }}>
              <h3 className="font-semibold break-words">{s.entity_name}</h3>
              <p className="text-sm line-clamp-2" style={muted}>{s.explanation}</p>
              <p className="text-sm tabular mt-1">
                Score {s.score.toFixed(2)}, {s.mention_count} mention(s), {new Date(s.last_seen_at).toLocaleDateString("fr-FR")}
              </p>
            </Link>
          ))}
          {data.recommendation && (
            <Link to={`/projects/${data.recommendation.project_id}/decisions`} className="block rounded-xl p-3" style={{ background: "var(--va-surface-sunken)" }}>
              <p className="text-sm" style={muted}>Recommandation à valider, {nameOf(data.recommendation.project_id)}</p>
              <h3 className="font-semibold">{data.recommendation.title}</h3>
              <p className="text-sm line-clamp-3">{data.recommendation.proposed_action}</p>
            </Link>
          )}
        </section>
      </div>
    </div>
  );
}
