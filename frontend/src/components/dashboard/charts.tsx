import { useState } from "react";

const path = (v: number[], w: number, h: number, max: number) =>
  v.map((n, i) => `${i ? "L" : "M"}${(i / Math.max(1, v.length - 1)) * w},${h - (n / max) * (h - 4) - 2}`).join(" ");

export function Sparkline({ values, color }: { values: number[]; color: string }) {
  return (
    <svg viewBox="0 0 100 32" preserveAspectRatio="none" className="w-24 h-8" aria-hidden="true">
      <path d={path(values, 100, 32, Math.max(1, ...values))} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

const dayLabel = (back: number) =>
  new Date(Date.now() - back * 86_400_000).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });

export function AreaChart({ current, previous }: { current: number[]; previous: number[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const n = current.length;
  const max = Math.max(4, ...current, ...previous);
  const line = path(current, 600, 220, max);
  return (
    <figure>
      <div className="flex gap-2">
        <div className="flex flex-col justify-between text-xs tabular h-56 text-right w-8" style={{ color: "var(--va-text-muted)" }}>
          <span>{max}</span><span>{Math.round(max / 2)}</span><span>0</span>
        </div>
        <div className="relative flex-1 min-w-0">
          <svg viewBox="0 0 600 220" preserveAspectRatio="none" className="w-full h-56" role="img"
            aria-label={`Documents collectés sur ${n} jours : ${current.reduce((a, b) => a + b, 0)}, période précédente : ${previous.reduce((a, b) => a + b, 0)}`}
            onPointerLeave={() => setHover(null)}
            onPointerMove={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              setHover(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - box.left) / box.width) * (n - 1)))));
            }}>
            {[2, 110, 218].map((y) => <line key={y} x1="0" x2="600" y1={y} y2={y} stroke="var(--va-border)" vectorEffect="non-scaling-stroke" />)}
            <path d={`${line} L600,220 L0,220 Z`} fill="var(--va-accent)" fillOpacity="0.16" />
            <path d={path(previous, 600, 220, max)} fill="none" stroke="var(--va-text-muted)" strokeDasharray="5 5" vectorEffect="non-scaling-stroke" />
            <path d={line} fill="none" stroke="var(--va-accent)" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
            {hover !== null && <line x1={(hover / (n - 1)) * 600} x2={(hover / (n - 1)) * 600} y1="0" y2="220" stroke="var(--va-accent)" vectorEffect="non-scaling-stroke" />}
          </svg>
          {hover !== null && (
            <div className="absolute top-2 left-2 rounded-lg px-3 py-2 text-sm pointer-events-none" style={{ background: "var(--va-surface)", border: "1px solid var(--va-border)" }}>
              {dayLabel(n - 1 - hover)} : <strong>{current[hover]}</strong>, avant {previous[hover]}
            </div>
          )}
        </div>
      </div>
      <figcaption className="flex justify-between text-xs ml-10 mt-1" style={{ color: "var(--va-text-muted)" }}>
        <span>{dayLabel(n - 1)}</span><span>{dayLabel(Math.floor(n / 2))}</span><span>{dayLabel(0)}</span>
      </figcaption>
    </figure>
  );
}

export const SERIES_COLORS = ["#7C4DF0", "#2F80ED", "#10A870", "#E8930C", "#D9468C", "#8A86A8"];

export function Donut({ rows }: { rows: { label: string; value: number }[] }) {
  const total = rows.reduce((a, r) => a + r.value, 0);
  let offset = 25;
  return (
    <div className="flex flex-wrap items-center gap-5">
      <svg viewBox="0 0 42 42" className="w-40 h-40 shrink-0" role="img" aria-label={`Répartition de ${total} documents par canal`}>
        <circle cx="21" cy="21" r="15.9155" fill="none" stroke="var(--va-border)" strokeWidth="6" />
        {rows.map((r, i) => {
          const share = (r.value / (total || 1)) * 100;
          const node = <circle key={r.label} cx="21" cy="21" r="15.9155" fill="none" stroke={SERIES_COLORS[i % 6]} strokeWidth="6" strokeDasharray={`${share} ${100 - share}`} strokeDashoffset={offset} />;
          offset -= share;
          return node;
        })}
        <text x="21" y="22.5" textAnchor="middle" fontSize="7" fontWeight="600" fill="var(--va-text)">{total}</text>
      </svg>
      <ul className="flex-1 min-w-36 text-sm space-y-1.5">
        {rows.map((r, i) => (
          <li key={r.label} className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full" style={{ background: SERIES_COLORS[i % 6] }} />
            <span className="flex-1">{r.label}</span>
            <span className="tabular font-semibold">{Math.round((r.value / total) * 100)} %</span>
            <span className="tabular w-10 text-right" style={{ color: "var(--va-text-muted)" }}>{r.value}</span>
          </li>
        ))}
        {!total && <li style={{ color: "var(--va-text-muted)" }}>Aucune collecte sur la période.</li>}
      </ul>
    </div>
  );
}
