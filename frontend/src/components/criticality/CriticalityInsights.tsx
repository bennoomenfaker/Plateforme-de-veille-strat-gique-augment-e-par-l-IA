import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api, { formatApiError } from "../../services/api";
import { ZONES, type Overview, type Zone } from "./criticality.data";
import { ZonePill } from "./criticality";

const box = { background: "var(--va-surface)", border: "1px solid var(--va-border)", color: "var(--va-text)" };
const ORDER: Zone[] = ["RED", "ORANGE", "YELLOW", "GREEN"];

export function Executive({ data }: { data: Overview }) {
  const { executive: e, summary } = data;
  return (
    <section className="rounded-2xl p-3 text-xs space-y-1" style={box}>
      <h2 className="font-bold text-sm">Vue décideur</h2>
      <p>
        {summary.RED} urgence(s), {summary.ORANGE} alerte(s), {summary.pending} à valider. Zones élevées sur 7 jours
        d’évaluation : {e.last7} (contre {e.previous7} les 7 jours précédents).
      </p>
      <p>
        Sujets critiques :{" "}
        {e.topics.length ? e.topics.map((t) => `${t.topic} (${t.documents})`).join(", ") : "aucun sujet extrait"}
      </p>
      {data.single_source_bias && (
        <p role="alert">⚠ Risque de biais : toutes les urgences viennent de {data.single_source_bias}.</p>
      )}
    </section>
  );
}

export function Timeline({ data }: { data: Overview }) {
  const total = (d: Overview["timeline"][number]) => ORDER.reduce((n, z) => n + d[z], 0);
  const max = Math.max(1, ...data.timeline.map(total));
  return (
    <section className="rounded-2xl p-3 text-xs" style={box}>
      <h2 className="font-bold text-sm">Évaluations des 30 derniers jours, par zone actuelle</h2>
      <div className="flex items-end gap-1" style={{ height: 96 }}>
        {data.timeline.map((d) => (
          <div key={d.date} className="flex-1 flex flex-col justify-end h-full"
            title={`${d.date} : ${ORDER.map((z) => `${ZONES[z].label} ${d[z]}`).join(", ")}`}>
            {ORDER.map((z) => (
              <div key={z} style={{ height: `${(d[z] / max) * 100}%`, background: ZONES[z].color }} />
            ))}
          </div>
        ))}
      </div>
      <p>{data.timeline[0]?.date} → {data.timeline.at(-1)?.date}</p>
    </section>
  );
}

export function Deadlines({ data, onOpen }: { data: Overview; onOpen: (id: string) => void }) {
  const days = new Map<string, Overview["deadlines"]>();
  for (const d of data.deadlines) {
    const day = new Date(d.at).toLocaleDateString("fr-FR");
    days.set(day, [...(days.get(day) ?? []), d]);
  }
  return (
    <details className="rounded-2xl p-3 text-xs" style={box}>
      <summary className="font-bold">Échéances à venir ou dépassées ({data.deadlines.length})</summary>
      {[...days].map(([day, rows]) => (
        <div key={day} className="pt-2">
          <strong>{day}</strong>
          {rows.map((d) => (
            <button key={d.id} className="block text-left" onClick={() => onOpen(d.id)}>
              <ZonePill zone={d.zone} /> {new Date(d.at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}{" "}
              {d.title ?? "Sans titre"}
              {new Date(d.at).getTime() < Date.now() && " — dépassée"}
            </button>
          ))}
        </div>
      ))}
    </details>
  );
}

export function SourceReliability({ data }: { data: Overview }) {
  return (
    <details className="rounded-2xl p-3 text-xs" style={box}>
      <summary className="font-bold">CRAAP moyen par source</summary>
      {data.source_reliability.length === 0 && <p>Aucune évaluation CRAAP exploitable.</p>}
      {data.source_reliability.map((s) => (
        <p key={s.source}>{s.source} : {s.craap.toFixed(2)}/2 ({s.documents} document(s))</p>
      ))}
    </details>
  );
}

export function ThresholdSettings({ projectId, data }: { projectId: string; data: Overview }) {
  const client = useQueryClient();
  const [form, setForm] = useState(data.thresholds);
  const save = useMutation({
    mutationFn: () => api.put(`/projects/${projectId}/criticality/thresholds`, form),
    onSuccess: () => client.invalidateQueries({ queryKey: ["criticality", projectId] }),
  });
  return (
    <details className="rounded-2xl p-3 text-xs" style={box}>
      <summary className="font-bold">Seuils du projet</summary>
      {(["red", "orange", "yellow"] as const).map((k) => (
        <label key={k} className="mr-3">
          {{ red: "Critique dès", orange: "Élevé dès", yellow: "Modéré dès" }[k]}{" "}
          <input type="number" min={2} max={16} value={form[k]} className="rounded p-1 w-16" style={box}
            onChange={(e) => setForm({ ...form, [k]: Number(e.target.value) })} />
        </label>
      ))}
      <button onClick={() => save.mutate()} disabled={save.isPending} className="rounded px-3 py-1" style={box}>Enregistrer</button>
      <p>Les libellés d’action restent ceux de la grille.</p>
      {save.isError && <p role="alert">{formatApiError(save.error, "Seuils refusés.")}</p>}
    </details>
  );
}

export function History({ projectId, itemId }: { projectId: string; itemId: string }) {
  const { data } = useQuery({
    queryKey: ["criticality", projectId, "history", itemId],
    queryFn: async () =>
      (await api.get<{ id: string; old_zone: Zone | null; new_zone: Zone; changed_at: string }[]>(
        `/projects/${projectId}/criticality/${itemId}/history`,
      )).data,
  });
  if (!data?.length) return null;
  return (
    <div className="text-xs">
      <strong>Historique des zones</strong>
      {data.map((h) => (
        <p key={h.id}>
          {new Date(h.changed_at).toLocaleString("fr-FR")} :{" "}
          {h.old_zone ? ZONES[h.old_zone].label : "première évaluation"} → {ZONES[h.new_zone].label}
        </p>
      ))}
    </div>
  );
}
