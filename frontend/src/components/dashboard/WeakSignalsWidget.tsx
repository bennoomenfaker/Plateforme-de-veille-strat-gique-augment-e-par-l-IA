
/* ─── Weak Signals widget ─── */
export function WeakSignalsWidget({ signals, onSelect, projectSelected }: {
  signals: any[]; onSelect: (s: any) => void; projectSelected: boolean;
}) {
  const severityColor = (score: number) => {
    if (score >= 0.7) return '#ef4444';
    if (score >= 0.5) return '#f59e0b';
    return '#A577FF';
  };

  return (
    <div className="rounded-2xl p-6" style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}>
      <div className="flex items-center justify-between mb-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest" style={{ color: 'var(--va-text-muted)' }}>
            Signaux faibles ({signals.filter((s: any) => s.score >= 0.3).length})
          </p>
          <p className="text-xs mt-0.5" style={{ color: 'var(--va-text-muted)' }}>
            Indicateurs heuristiques calculés à partir des items enrichis — cliquer pour détail + explication IA.
          </p>
        </div>
      </div>

      {(!signals || signals.length === 0) ? (
        <div className="py-8 text-center rounded-xl" style={{ background: 'var(--va-border)' }}>
          <p className="text-xs font-medium mb-1" style={{ color: 'var(--va-text-secondary)' }}>Aucun signal faible détecté</p>
          <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>{projectSelected ? 'Aucun signal faible détecté pour le moment.' : 'Sélectionne un projet en haut de page pour consulter ses signaux.'}</p>
        </div>
      ) : (
        <div className="space-y-2">
          {signals.slice(0, 10).map((s: any) => (
            <button key={s.id} onClick={() => onSelect(s)}
              className="w-full text-left rounded-xl p-3 flex items-center gap-3 transition hover:opacity-90"
              style={{ background: 'var(--va-border)', border: '1px solid var(--va-border-strong)' }}>
              <div className="w-9 h-9 rounded-lg flex items-center justify-center text-xs font-bold shrink-0"
                style={{ background: severityColor(s.score), color: 'white' }} title="Score global /100">
                {Math.round(s.score * 100)}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-white truncate">{s.entity_name}</p>
                <p className="text-xs mt-0.5" style={{ color: 'var(--va-text-secondary)' }}>
                  {s.entity_type === 'ENTITY' ? 'Entité' : 'Sujet'} · {s.source_count} source(s) · {s.mention_count} mention(s)
                </p>
                {s.explanation && (
                  <p className="text-xs mt-1 italic truncate" style={{ color: 'var(--va-text-muted)' }}>{s.explanation}</p>
                )}
              </div>
              <div className="flex gap-1 text-xs font-medium shrink-0">
                {[
                  { label: 'N', name: 'Nouveauté', value: s.novelty_score, color: 'var(--va-accent-text)' },
                  { label: 'C', name: 'Croissance', value: s.growth_score, color: 'var(--va-success)' },
                  { label: 'S', name: 'Sources', value: s.cross_source_score, color: 'var(--va-warning)' },
                  { label: 'F', name: 'Fréquence', value: s.frequency_score, color: 'var(--va-text-secondary)' },
                ].map(m => (
                  <span key={m.label} title={`${m.name}: ${Math.round(m.value * 10)}/10`}
                    className="px-1.5 h-5 rounded flex items-center justify-center"
                    style={{ background: `${m.color}20`, color: m.color }}>
                    {m.label}{Math.round(m.value * 10)}
                  </span>
                ))}
              </div>
            </button>
          ))}
          <p className="text-xs pt-1" style={{ color: 'var(--va-text-muted)' }}>
            Légende : N=Nouveauté, C=Croissance, S=Sources croisées, F=Fréquence (0-10). Score global = N×30% + C×30% + S×25% + F×15%.
          </p>
        </div>
      )}
    </div>
  );
}
