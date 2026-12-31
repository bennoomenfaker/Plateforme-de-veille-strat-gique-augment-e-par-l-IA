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
const zoneOf = (s: number): Zone =>
  s >= 12 ? "RED" : s >= 8 ? "ORANGE" : s >= 4 ? "YELLOW" : "GREEN";
const box = {
  background: "#FFFFFF",
  border: "1px solid #D6CBFA",
  color: "#150A35",
};

function Editor({
  projectId,
  doc,
}: {
  projectId: string;
  doc: CriticalityDoc;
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
        <ZonePill zone={zoneOf(score)} text={`Score ${score}`} />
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
  const { data, isLoading, isError } = useCriticality(projectId);
  const [open, setOpen] = useState(params.get("doc") ?? "");
  const [cell, setCell] = useState<string | null>(null);
  const [zone, setZone] = useState<Zone | null>(null);
  const [amdec, setAmdec] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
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

  const docs = data?.documents ?? [];
  const zoneFor = (d: CriticalityDoc) =>
    amdec
      ? (d.criticality?.adjusted_zone ?? d.criticality?.zone)
      : d.criticality?.zone;
  const active = docs.filter(
    (d) => d.criticality && d.criticality.status !== "DISMISSED",
  );
  const shown = docs
    .filter(
      (d) =>
        !cell ||
        (d.criticality &&
          `${d.criticality.urgency}-${d.criticality.impact}` === cell),
    )
    .filter((d) => !zone || zoneFor(d) === zone)
    .sort((a, b) => (b.criticality?.score ?? 0) - (a.criticality?.score ?? 0));

  return (
    <Layout>
      <div className="p-4 space-y-4" style={{ color: "#150A35" }}>
        <h1 className="text-xl font-bold">
          Matrice de criticité de l’information
        </h1>
        <p className="text-xs">
          Score = Impact × Urgence. Le mode AMDEC (× CRAAP / 2) signale les
          sources fragiles sans remplacer la zone officielle.
        </p>
        {isLoading && <p>Chargement…</p>}
        {isError && <p role="alert">Impossible de charger la matrice.</p>}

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
                    const z = ZONES[zoneOf(u * i)];
                    const count = active.filter(
                      (d) =>
                        d.criticality!.urgency === u &&
                        d.criticality!.impact === i,
                    ).length;
                    return (
                      <td key={key}>
                        <button
                          onClick={() => setCell(cell === key ? null : key)}
                          className="w-full rounded-lg py-3 font-bold"
                          style={{
                            background: z.bg,
                            color: z.color,
                            outline:
                              cell === key ? "2px solid #4B2E9E" : "none",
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
          <button
            onClick={() => {
              setZone(null);
              setCell(null);
            }}
            className="rounded px-3 py-1"
            style={box}
          >
            Tous
          </button>
          {(Object.keys(ZONES) as Zone[]).map((z) => (
            <button
              key={z}
              onClick={() => setZone(zone === z ? null : z)}
              aria-pressed={zone === z}
            >
              <ZonePill
                zone={z}
                text={`${ZONES[z].label} : ${active.filter((d) => zoneFor(d) === z).length}`}
              />
            </button>
          ))}
          <label>
            <input
              type="checkbox"
              checked={amdec}
              onChange={(e) => setAmdec(e.target.checked)}
            />{" "}
            Mode AMDEC
          </label>
          {selected.length > 0 && (
            <>
              <button
                onClick={() => review.mutate("VALIDATED")}
                className="rounded px-3 py-1"
                style={box}
              >
                Valider ({selected.length})
              </button>
              <button
                onClick={() => review.mutate("DISMISSED")}
                className="rounded px-3 py-1"
                style={box}
              >
                Écarter
              </button>
            </>
          )}
        </div>

        {!isLoading && !shown.length && (
          <p className="text-sm">Aucun document dans cette sélection.</p>
        )}
        {shown.map((d) => {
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
                <Editor key={d.id} projectId={projectId} doc={d} />
              )}
            </div>
          );
        })}
      </div>
    </Layout>
  );
}
