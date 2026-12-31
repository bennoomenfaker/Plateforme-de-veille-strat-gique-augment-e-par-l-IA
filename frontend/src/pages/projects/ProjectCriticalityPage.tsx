import { useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import Layout from "../../components/layout/Layout";
import api, { formatApiError } from "../../services/api";
import type {
  CriticalityDoc,
  Zone,
} from "../../components/criticality/criticality.data";
import {
  useCriticality,
  ZONES,
} from "../../components/criticality/criticality.data";
import { ZonePill } from "../../components/criticality/criticality";
import type { Query } from "../../components/criticality/criticality.data";
import {
  Deadlines,
  Executive,
  History,
  SourceReliability,
  ThresholdSettings,
  Timeline,
} from "../../components/criticality/CriticalityInsights";

const IMPACT = ["Faible (bruit)", "Modéré", "Majeur", "Critique"];
const URGENCY = [
  "Plus de 6 mois",
  "1 à 6 mois",
  "1 à 4 semaines",
  "Moins de 48 h",
];
const NATURE: Record<string, string> = {
  NEUTRAL: "Neutre",
  OPPORTUNITY: "Opportunité",
  THREAT: "Menace",
  WEAK_SIGNAL: "Signal faible",
};
const zoneOf = (s: number, t = { red: 12, orange: 8, yellow: 4 }): Zone =>
  s >= t.red ? "RED" : s >= t.orange ? "ORANGE" : s >= t.yellow ? "YELLOW" : "GREEN";
const box = {
  background: "var(--va-surface)",
  border: "1px solid var(--va-border)",
  color: "var(--va-text)",
};

function Editor({
  projectId,
  doc,
  thresholds,
}: {
  projectId: string;
  doc: CriticalityDoc;
  thresholds?: { red: number; orange: number; yellow: number };
}) {
  const client = useQueryClient();
  const c = doc.criticality;
  const [form, setForm] = useState({
    impact: c?.impact ?? 1,
    urgency: c?.urgency ?? 1,
    nature: c?.nature ?? "NEUTRAL",
    impact_rationale: c?.impact_rationale ?? "",
    urgency_rationale: c?.urgency_rationale ?? "",
  });
  const base = `/projects/${projectId}/criticality/${doc.id}`;
  const send = useMutation({
    mutationFn: (ai: boolean) =>
      api.post(ai ? `${base}/propose` : base, ai ? undefined : form, {
        timeout: 320000,
      }),
    onSuccess: async (res) => {
      const d = res.data;
      setForm({
        impact: d.impact,
        urgency: d.urgency,
        nature: d.nature,
        impact_rationale: d.impact_rationale,
        urgency_rationale: d.urgency_rationale,
      });
      await client.invalidateQueries({ queryKey: ["criticality", projectId] });
    },
  });
  const select = (key: "impact" | "urgency", labels: string[]) => (
    <select
      value={form[key]}
      onChange={(e) => setForm({ ...form, [key]: Number(e.target.value) })}
      className="rounded p-1"
      style={box}
    >
      {labels.map((l, i) => (
        <option key={l} value={i + 1}>
          {i + 1} — {l}
        </option>
      ))}
    </select>
  );
  const text = (
    key: "impact_rationale" | "urgency_rationale",
    label: string,
  ) => (
    <textarea
      aria-label={label}
      placeholder={label}
      value={form[key]}
      onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      className="w-full rounded p-2"
      style={box}
    />
  );
  const score = form.impact * form.urgency;
  return (
    <div className="space-y-2 pt-3 text-xs">
      <div className="flex flex-wrap gap-2 items-center">
        <label>Impact {select("impact", IMPACT)}</label>
        <label>Urgence {select("urgency", URGENCY)}</label>
        <select
          aria-label="Nature"
          value={form.nature}
          onChange={(e) => setForm({ ...form, nature: e.target.value })}
          className="rounded p-1"
          style={box}
        >
          {Object.entries(NATURE).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <ZonePill zone={zoneOf(score, thresholds)} text={`Score ${score}`} />
        {doc.craap !== null && (
          <span>Ajusté CRAAP : {((score * doc.craap) / 2).toFixed(1)}</span>
        )}
      </div>
      {text("impact_rationale", "Justification de l’impact")}
      {text("urgency_rationale", "Justification de l’urgence")}
      <div className="flex gap-2">
        <button
          disabled={send.isPending}
          onClick={() => send.mutate(true)}
          className="rounded px-3 py-1"
          style={box}
        >
          Proposer avec l’IA
        </button>
        <button
          disabled={send.isPending}
          onClick={() => send.mutate(false)}
          className="rounded px-3 py-1 font-bold"
          style={box}
        >
          Enregistrer et valider
        </button>
      </div>
      {send.isPending && <p>En cours…</p>}
      {send.isError && (
        <p role="alert">{formatApiError(send.error, "Action impossible.")}</p>
      )}
    </div>
  );
}

export default function ProjectCriticalityPage() {
  const { id: projectId = "" } = useParams();
  const [params] = useSearchParams();
  const client = useQueryClient();
  const [open, setOpen] = useState(params.get("doc") ?? "");
  const [filters, setFilters] = useState<Query>({ doc: params.get("doc") ?? undefined });
  const [table, setTable] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const { data, isLoading, isError } = useCriticality(projectId, filters);
  // Tout changement de filtre revient à la page 1 et vide la sélection.
  const set = (patch: Query) => {
    setSelected([]);
    setFilters({ ...filters, doc: undefined, page: 1, ...patch });
  };
  const sortBy = (sort: string) =>
    set({ sort, dir: filters.sort === sort && filters.dir === "asc" ? "desc" : "asc" });
  const download = async () => {
    const res = await api.get(`/projects/${projectId}/criticality/export`, { params: filters, responseType: "blob" });
    const url = URL.createObjectURL(res.data as Blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "criticite.csv";
    a.click();
    URL.revokeObjectURL(url);
  };
  const review = useMutation({
    mutationFn: (status: string) =>
      api.post(`/projects/${projectId}/criticality/review`, {
        ids: selected,
        status,
      }),
    onSuccess: () => {
      setSelected([]);
      client.invalidateQueries({ queryKey: ["criticality", projectId] });
    },
  });

  const shown = data?.documents ?? [];
  const toggle = (id: string, on: boolean) =>
    setSelected(on ? [...selected, id] : selected.filter((x) => x !== id));

  return (
    <Layout>
      <div className="p-4 space-y-4" style={{ color: "var(--va-text)" }}>
        <h1 className="text-xl font-bold">
          Matrice de criticité de l’information
        </h1>
        <p className="text-xs">
          Score = Impact × Urgence. Le mode AMDEC (× CRAAP / 2) signale les
          sources fragiles sans remplacer la zone officielle.
        </p>
        {isLoading && <p>Chargement…</p>}
        {isError && <p role="alert">Impossible de charger la matrice.</p>}

        {data && <Executive data={data} />}

        <div className="rounded-2xl p-3 overflow-x-auto" style={box}>
          <table className="w-full text-center text-xs">
            <thead>
              <tr>
                <th>Urgence \ Impact</th>
                {IMPACT.map((l, i) => (
                  <th key={l}>
                    {i + 1} · {l}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[4, 3, 2, 1].map((u) => (
                <tr key={u}>
                  <th>
                    {u} · {URGENCY[u - 1]}
                  </th>
                  {[1, 2, 3, 4].map((i) => {
                    const key = `${u}-${i}`;
                    const z = ZONES[zoneOf(u * i, data?.thresholds)];
                    const count = data?.cells[key] ?? 0;
                    return (
                      <td key={key}>
                        <button
                          onClick={() => set({ cell: filters.cell === key ? undefined : key })}
                          className="w-full rounded-lg py-3 font-bold"
                          style={{
                            background: z.bg,
                            color: z.color,
                            outline:
                              filters.cell === key ? "2px solid #4B2E9E" : "none",
                          }}
                        >
                          {count}
                          <span className="block text-[9px] font-normal">
                            score {u * i}
                          </span>
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap gap-2 items-center text-xs">
          <button onClick={() => { setSelected([]); setFilters({}); }} className="rounded px-3 py-1" style={box}>
            Tous
          </button>
          {(Object.keys(ZONES) as Zone[]).map((z) => (
            <button key={z} onClick={() => set({ zone: filters.zone === z ? undefined : z })} aria-pressed={filters.zone === z}>
              <ZonePill zone={z} text={`${ZONES[z].label} : ${data?.summary[z] ?? 0}`} />
            </button>
          ))}
          <label>
            <input type="checkbox" checked={filters.amdec === "1"} onChange={(e) => set({ amdec: e.target.checked ? "1" : undefined })} />{" "}
            Filtrer en mode AMDEC
          </label>
        </div>

        <div className="flex flex-wrap gap-2 items-center text-xs">
          <select aria-label="Nature" value={filters.nature ?? ""} onChange={(e) => set({ nature: e.target.value || undefined })} className="rounded p-1" style={box}>
            <option value="">Toutes natures</option>
            {Object.entries(NATURE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <select aria-label="Source" value={filters.source ?? ""} onChange={(e) => set({ source: e.target.value || undefined })} className="rounded p-1 max-w-48" style={box}>
            <option value="">Toutes sources</option>
            {data?.sources.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
          <label>Du <input type="date" value={filters.from ?? ""} onChange={(e) => set({ from: e.target.value || undefined })} className="rounded p-1" style={box} /></label>
          <label>au <input type="date" value={filters.to ?? ""} onChange={(e) => set({ to: e.target.value || undefined })} className="rounded p-1" style={box} /></label>
          <select aria-label="CRAAP minimal" value={filters.minCraap ?? ""} onChange={(e) => set({ minCraap: e.target.value || undefined })} className="rounded p-1" style={box}>
            <option value="">Tout CRAAP</option>
            <option value="1">CRAAP ≥ 1</option>
            <option value="1.5">CRAAP ≥ 1,5</option>
          </select>
          <button onClick={() => setTable(!table)} className="rounded px-3 py-1" style={box}>{table ? "Vue cartes" : "Vue tableau"}</button>
          <button onClick={download} className="rounded px-3 py-1" style={box}>Exporter CSV</button>
          {selected.length > 0 && (
            <>
              <button onClick={() => review.mutate("VALIDATED")} className="rounded px-3 py-1" style={box}>Valider ({selected.length})</button>
              <button onClick={() => review.mutate("DISMISSED")} className="rounded px-3 py-1" style={box}>Écarter</button>
            </>
          )}
        </div>

        {!isLoading && !shown.length && <p className="text-sm">Aucun document dans cette sélection.</p>}
        {table && shown.length > 0 && (
          <div className="rounded-2xl p-3 overflow-x-auto" style={box}>
            <table className="w-full text-xs text-left">
              <thead>
                <tr>
                  <th />
                  {([["title", "Titre"], ["source", "Source"], ["craap", "CRAAP"], ["score", "Score"]] as const).map(([k, l]) => (
                    <th key={k}><button onClick={() => sortBy(k)}>{l} ↕</button></th>
                  ))}
                  <th>I × U</th><th>Zone</th><th>Action</th>
                  <th><button onClick={() => sortBy("deadline")}>Échéance ↕</button></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((d) => {
                  const c = d.criticality;
                  return (
                    <tr key={d.id}>
                      <td>{c && <input type="checkbox" aria-label="Sélectionner" checked={selected.includes(d.id)} onChange={(e) => toggle(d.id, e.target.checked)} />}</td>
                      <td><button className="text-left" onClick={() => { setTable(false); setOpen(d.id); }}>{d.title ?? "Sans titre"}</button></td>
                      <td>{d.source ?? "—"}</td>
                      <td>{d.craap?.toFixed(1) ?? "—"}</td>
                      <td>{c?.score ?? "—"}</td>
                      <td>{c ? `${c.impact} × ${c.urgency}` : "—"}</td>
                      <td>{c ? <ZonePill zone={c.zone} /> : "—"}</td>
                      <td>{c?.action ?? "À évaluer"}</td>
                      <td>{c?.action_deadline ? new Date(c.action_deadline).toLocaleString("fr-FR") : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {!table && shown.map((d) => {
          const c = d.criticality;
          return (
            <div key={d.id} className="rounded-2xl p-3" style={box}>
              <div className="flex gap-2 items-start">
                {c && (
                  <input
                    type="checkbox"
                    aria-label="Sélectionner"
                    checked={selected.includes(d.id)}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? [...selected, d.id]
                          : selected.filter((x) => x !== d.id),
                      )
                    }
                  />
                )}
                <button
                  className="text-left flex-1"
                  onClick={() => setOpen(open === d.id ? "" : d.id)}
                >
                  <span className="block text-sm font-semibold">
                    {d.title ?? "Sans titre"}
                  </span>
                  <span className="block text-xs">
                    {d.source ?? "Source inconnue"} · CRAAP{" "}
                    {d.craap === null
                      ? "non évalué"
                      : `${d.craap.toFixed(1)}/2`}
                    {d.missing.length > 0 &&
                      ` · Incomplet : ${d.missing.join(", ")}`}
                  </span>
                </button>
                {c && (
                  <ZonePill zone={c.zone} text={`${c.score} — ${c.action}`} />
                )}
              </div>
              {c && (
                <p className="text-xs mt-1">
                  {c.status === "PENDING"
                    ? "Proposition à valider"
                    : c.status === "VALIDATED"
                      ? "Validée"
                      : "Écartée"}{" "}
                  · {NATURE[c.nature]}
                  {c.weak_source && " · ⚠ Fiabilité de la source insuffisante"}
                </p>
              )}
              {open === d.id && (
                <>
                  <Editor key={d.id} projectId={projectId} doc={d} thresholds={data?.thresholds} />
                  <History projectId={projectId} itemId={d.id} />
                </>
              )}
            </div>
          );
        })}
        {data && data.pages > 1 && (
          <nav className="flex gap-3 items-center text-xs">
            <button disabled={data.page <= 1} onClick={() => set({ page: data.page - 1 })} className="rounded px-3 py-1" style={box}>Précédent</button>
            <span>Page {data.page}/{data.pages} · {data.total} document(s)</span>
            <button disabled={data.page >= data.pages} onClick={() => set({ page: data.page + 1 })} className="rounded px-3 py-1" style={box}>Suivant</button>
          </nav>
        )}
        {data && (
          <>
            <Timeline data={data} />
            <Deadlines data={data} onOpen={(docId) => { setTable(false); setOpen(docId); setSelected([]); setFilters({ doc: docId }); }} />
            <SourceReliability data={data} />
            <ThresholdSettings key={JSON.stringify(data.thresholds)} projectId={projectId} data={data} />
          </>
        )}
      </div>
    </Layout>
  );
}
