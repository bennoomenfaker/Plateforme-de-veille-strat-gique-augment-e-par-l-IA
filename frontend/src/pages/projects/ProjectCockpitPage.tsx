import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Layout from "../../components/layout/Layout";
import api, { formatApiError, processingService } from "../../services/api";
import { useCriticality, ZONES, type Zone } from "../../components/criticality/criticality.data";
import { Timeline } from "../../components/criticality/CriticalityInsights";

interface CollectionOverview {
  total: number;
  n8n: number;
  pending: number;
  outside_keywords: number;
  sources: { source: string; total: number; n8n: number; last: string | null }[];
}

const panel = { background: "var(--va-surface)", border: "1px solid var(--va-border)" };

export default function ProjectCockpitPage() {
  const { id: projectId = "" } = useParams();
  const client = useQueryClient();
  const collection = useQuery({
    queryKey: ["collection-overview", projectId],
    refetchInterval: 30_000,
    queryFn: async () => (await api.get<CollectionOverview>(`/projects/${projectId}/collection-overview`)).data,
  });
  const criticality = useCriticality(projectId, { limit: 1 });
  const process = useMutation({
    mutationFn: () => processingService.processProject(projectId),
    onSuccess: () => client.invalidateQueries(),
  });
  const c = collection.data;
  const k = criticality.data;
  const max = Math.max(1, ...(c?.sources.map((s) => s.total) ?? []));

  return (
    <Layout>
      <div className="p-4 sm:p-8 max-w-6xl mx-auto space-y-6" style={{ color: "var(--va-text)" }}>
        <h1 className="text-2xl font-bold">Tableau de bord du projet</h1>
        {(collection.isError || criticality.isError) && <p role="alert">Certaines données n’ont pas pu être chargées.</p>}

        {/* Le seul élément mis en avant : ce qui attend une action. */}
        <section className="rounded-2xl p-5" style={panel}>
          <p className="text-3xl font-bold tabular">{c ? c.pending : "…"}</p>
          <p>document(s) collecté(s) en attente de traitement</p>
          {!!c?.pending && (
            <button onClick={() => process.mutate()} disabled={process.isPending}
              className="mt-3 rounded-lg px-4 py-2 font-semibold cursor-pointer"
              style={{ background: "#6D3FD9", color: "#FFFFFF" }}>
              {process.isPending ? "Traitement en cours…" : "Traiter les documents"}
            </button>
          )}
          {process.isError && <p role="alert">{formatApiError(process.error, "Traitement impossible.")}</p>}
        </section>

        <dl className="grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-3">
          {[
            ["Collectés", c?.total],
            ["Reçus de n8n", c?.n8n],
            ["Hors mots clés, à vérifier", c?.outside_keywords],
            ["Criticités à valider", k?.summary.pending],
          ].map(([label, value]) => (
            <div key={label as string}>
              <dt className="text-sm" style={{ color: "var(--va-text-muted)" }}>{label}</dt>
              <dd className="text-xl font-semibold tabular">{value ?? "…"}</dd>
            </div>
          ))}
        </dl>

        <div className="grid lg:grid-cols-2 gap-6">
          <section className="rounded-2xl p-5" style={panel}>
            <h2 className="font-bold mb-3">Documents par source</h2>
            {c && !c.sources.length && (
              <p>Aucun document. <Link className="underline" to={`/projects/${projectId}`}>Ajoutez une source de collecte.</Link></p>
            )}
            {c?.sources.slice(0, 8).map((s) => (
              <div key={s.source} className="mb-2 text-sm">
                <p>{s.source} : {s.total}{s.n8n > 0 && `, dont ${s.n8n} via n8n`}</p>
                <div className="h-2 rounded" style={{ width: `${(s.total / max) * 100}%`, background: "#8B5CF6" }} />
              </div>
            ))}
            <Link className="underline text-sm" to={`/projects/${projectId}/raw-items`}>Voir les données brutes</Link>
          </section>

          <section className="rounded-2xl p-5" style={panel}>
            <h2 className="font-bold mb-3">Criticité des informations</h2>
            {(Object.keys(ZONES) as Zone[]).map((z) => (
              <p key={z} className="flex items-center gap-2 text-sm mb-1">
                <span className="inline-block w-3 h-3 rounded-sm" style={{ background: ZONES[z].color }} />
                {ZONES[z].label} : <strong className="tabular">{k?.summary[z] ?? "…"}</strong>
              </p>
            ))}
            <Link className="underline text-sm" to={`/projects/${projectId}/criticality`}>Ouvrir la matrice</Link>
          </section>
        </div>

        {k && <Timeline data={k} />}
      </div>
    </Layout>
  );
}
