import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Layout from "../../components/layout/Layout";
import { useAuth } from "../../context/AuthContext";
import api, { formatApiError } from "../../services/api";
import { AreaChart, Donut, Sparkline } from "../../components/dashboard/charts";

type Series = { current: number[]; previous: number[] };
interface Data {
  totals: { projects: number; signals: number; pending_risks: number; pending_recommendations: number; high_risks: number };
  series: { documents: Series; processed: Series; signals: Series; risks: Series };
  channels: { channel: string; count: number }[];
  projects: { id: string; name: string; documents: number; stage: number; next: { label: string; to: string } }[];
  documents: { id: string; project_id: string; project: string; title: string | null; source: string | null; at: string; processed: boolean }[];
  tasks: { id: string; project_id: string; project: string; title: string; due_date: string | null }[];
  signals: { id: string; project_id: string; project: string; entity_name: string; score: number; last_seen_at: string }[];
}

const STAGES = ["Cadrage", "Collecte", "Traitement", "Analyse", "Décision"];
const card = { background: "var(--va-surface)", border: "1px solid var(--va-border)" };
const muted = { color: "var(--va-text-muted)" };
const link = { color: "var(--va-accent-text)" };
const total = (v: number[]) => v.reduce((a, b) => a + b, 0);
const date = (v: string) => new Date(v).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });

function Kpi({ label, series, color, note }: { label: string; series: Series; color: string; note?: string }) {
  const now = total(series.current);
  const before = total(series.previous);
  const delta = before ? Math.round(((now - before) / before) * 100) : null;
  return (
    <div className="rounded-2xl p-4" style={card}>
      <p className="text-sm" style={muted}>{label}</p>
      <div className="flex items-end justify-between gap-2">
        <p className="text-3xl font-semibold tabular">{now}</p>
        <Sparkline values={series.current} color={color} />
      </div>
      <p className="text-sm mt-1" style={muted}>
        {delta === null ? "Pas de période précédente" : <><strong style={{ color: delta < 0 ? "var(--va-danger)" : "var(--va-success)" }}>{delta > 0 ? "+" : ""}{delta} %</strong> sur la période précédente</>}
        {note && <span className="block">{note}</span>}
      </p>
    </div>
  );
}

function Panel({ title, action, children, className = "" }: { title: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl p-4 sm:p-5 min-w-0 ${className}`} style={card}>
      <div className="flex items-center justify-between gap-3 mb-4">
        <h2 className="font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export default function OverviewPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [days, setDays] = useState(30);
  const [search, setSearch] = useState("");
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["portfolio", days],
    refetchInterval: 60_000,
    queryFn: async () => (await api.get<Data>("/projects/portfolio", { params: { days } })).data,
  });
  const done = useMutation({
    mutationFn: (t: { id: string; project_id: string }) => api.patch(`/projects/${t.project_id}/action-items/${t.id}`, { status: "COMPLETED" }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["portfolio"] }),
  });
  const matches = search.trim()
    ? (data?.projects ?? []).filter((p) => p.name.toLowerCase().includes(search.trim().toLowerCase())).slice(0, 6)
    : [];
  const name = ((user as { nom?: string } | null)?.nom ?? "").split(" ")[0];

  return (
    <Layout>
      <div className="p-4 sm:p-6 max-w-[1440px] mx-auto space-y-5" style={{ color: "var(--va-text)" }}>
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl sm:text-3xl font-semibold">Bonjour{name && `, ${name}`}</h1>
            <p style={muted}>Ce qui se passe dans vos veilles.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <form role="search" className="relative" onSubmit={(e) => { e.preventDefault(); if (matches[0]) navigate(`/projects/${matches[0].id}`); }}>
              <input type="search" aria-label="Rechercher un projet" placeholder="Rechercher un projet" value={search} onChange={(e) => setSearch(e.target.value)} className="rounded-lg px-3 py-2 w-56" style={card} />
              {matches.length > 0 && (
                <ul className="absolute z-20 mt-1 w-full rounded-lg p-1 shadow-lg" style={card}>
                  {matches.map((p) => <li key={p.id}><Link className="block px-2 py-1.5" to={`/projects/${p.id}`}>{p.name}</Link></li>)}
                </ul>
              )}
            </form>
            <select aria-label="Période" value={days} onChange={(e) => setDays(Number(e.target.value))} className="rounded-lg px-3 py-2" style={card}>
              <option value={7}>7 jours</option><option value={30}>30 jours</option><option value={90}>90 jours</option>
            </select>
            <Link to="/alertes" className="rounded-lg px-3 py-2" style={card}>Alertes</Link>
            <Link to="/projects/new" className="rounded-lg px-3 py-2 font-semibold" style={{ background: "#6D3FD9", color: "#FFFFFF" }}>Nouveau projet</Link>
          </div>
        </header>

        {isLoading && <p role="status" style={muted}>Chargement du tableau de bord…</p>}
        {isError && <p role="alert">Le tableau de bord n’a pas pu être chargé. <button className="underline" onClick={() => refetch()}>Réessayer</button></p>}
        {data && (
          <>
            <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <Kpi label="Documents collectés" series={data.series.documents} color="#7C4DF0" />
              <Kpi label="Documents traités" series={data.series.processed} color="#10A870" />
              <Kpi label="Nouveaux signaux faibles" series={data.series.signals} color="#E8930C" note={`${data.totals.signals} actifs au total`} />
              <Kpi label="Nouveaux risques" series={data.series.risks} color="#2F80ED" note={`${data.totals.high_risks} élevés ou critiques (10 et plus)`} />
            </div>

            <div className="grid xl:grid-cols-3 gap-4">
              <Panel title="Collecte dans le temps" className="xl:col-span-2" action={<span className="text-xs" style={muted}>Trait plein : période. Pointillé : précédente.</span>}>
                <AreaChart {...data.series.documents} />
              </Panel>
              <Panel title="Documents par canal">
                <Donut rows={data.channels.map((c) => ({ label: c.channel, value: c.count }))} />
              </Panel>
            </div>

            <div className="grid xl:grid-cols-3 gap-4 items-start">
              <Panel title="Vos projets : prochaine action" className="xl:col-span-2" action={<Link to="/projects" className="text-sm font-semibold" style={link}>Tous les projets ({data.totals.projects})</Link>}>
                {!data.projects.length && <p style={muted}>Aucun projet. Créez le premier pour commencer la veille.</p>}
                {data.projects.slice(0, 6).map((p) => (
                  <div key={p.id} className="flex flex-wrap items-center gap-3 py-2.5 border-t" style={{ borderColor: "var(--va-border)" }}>
                    <div className="flex-1 min-w-40">
                      <Link to={`/projects/${p.id}`} className="font-semibold break-words">{p.name}</Link>
                      <p className="text-sm" style={muted}>Étape {p.stage}/5, {STAGES[p.stage - 1]}. {p.documents} document(s).</p>
                    </div>
                    <div className="flex gap-1 w-28" aria-hidden="true">
                      {STAGES.map((s, i) => <span key={s} className="h-1.5 flex-1 rounded-full" style={{ background: i < p.stage ? "var(--va-accent)" : "var(--va-border)" }} />)}
                    </div>
                    <Link to={p.next.to} className="rounded-lg px-3 py-1.5 text-sm font-semibold" style={{ background: "var(--va-surface-sunken)", ...link }}>{p.next.label}</Link>
                  </div>
                ))}
              </Panel>
              <Panel title="Tâches à faire" action={<span className="text-sm" style={muted}>{data.totals.pending_risks} risque(s), {data.totals.pending_recommendations} recommandation(s) à valider</span>}>
                {!data.tasks.length && <p style={muted}>Aucune action ouverte. Elles viennent des plans d’action.</p>}
                {data.tasks.map((t) => (
                  <label key={t.id} className="flex gap-3 py-2 cursor-pointer">
                    <input type="checkbox" checked={done.isPending && done.variables?.id === t.id} disabled={done.isPending} onChange={() => done.mutate(t)} />
                    <span className="flex-1 min-w-0">
                      <span className="block break-words">{t.title}</span>
                      <span className="text-sm" style={t.due_date && new Date(t.due_date) < new Date() ? { color: "var(--va-danger)" } : muted}>
                        {t.project}{t.due_date && `, échéance ${date(t.due_date)}`}
                      </span>
                    </span>
                  </label>
                ))}
                {done.isError && <p role="alert">{formatApiError(done.error, "La tâche n’a pas été modifiée.")}</p>}
              </Panel>
            </div>

            <div className="grid xl:grid-cols-3 gap-4 items-start">
              <Panel title="Derniers documents" className="xl:col-span-2" action={<Link to="/dashboard/analyse" className="text-sm font-semibold" style={link}>Analyse détaillée</Link>}>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left min-w-[36rem]">
                    <thead style={muted}><tr><th className="py-2 font-medium">Titre</th><th className="font-medium">Projet</th><th className="font-medium">Collecté</th><th className="font-medium">Statut</th></tr></thead>
                    <tbody>
                      {data.documents.map((d) => (
                        <tr key={d.id} className="border-t" style={{ borderColor: "var(--va-border)" }}>
                          <td className="py-2.5 pr-3 max-w-xs truncate" title={d.title ?? undefined}><Link to={`/projects/${d.project_id}/raw-items`}>{d.title ?? d.source ?? "Sans titre"}</Link></td>
                          <td className="pr-3 max-w-40 truncate">{d.project}</td>
                          <td className="pr-3 whitespace-nowrap">{date(d.at)}</td>
                          <td style={{ color: d.processed ? "var(--va-success)" : "var(--va-warning)" }}>{d.processed ? "Traité" : "En attente"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!data.documents.length && <p style={muted}>Aucun document collecté.</p>}
              </Panel>
              <Panel title="Signaux récents" action={<Link to="/alertes" className="text-sm font-semibold" style={link}>Toutes les alertes</Link>}>
                {!data.signals.length && <p style={muted}>Aucun signal actif.</p>}
                {data.signals.map((x) => (
                  <Link key={x.id} to={`/projects/${x.project_id}/insights`} className="block py-2 border-t" style={{ borderColor: "var(--va-border)" }}>
                    <span className="block font-semibold break-words">{x.entity_name}</span>
                    <span className="text-sm" style={muted}>{x.project}, score {x.score.toFixed(2)}, {date(x.last_seen_at)}</span>
                  </Link>
                ))}
              </Panel>
            </div>
          </>
        )}
      </div>
    </Layout>
  );
}
