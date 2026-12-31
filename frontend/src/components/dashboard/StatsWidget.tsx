
/* ─── Stats widget ─── */
export function StatsWidget({ current, previous, delta }: any) {
  if (!current) return (
    <div className="rounded-2xl p-6" style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}>
      <p className="text-xs font-bold uppercase tracking-widest mb-2" style={{ color: 'var(--va-text-muted)' }}>Statistiques</p>
      <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Aucune donnée enrichie sur la période sélectionnée.</p>
    </div>
  );
  const items = [
    { label: 'Enrichis IA', value: current.overview?.total_enriched ?? 0, key: 'total_enriched', color: 'var(--va-accent-text)' },
    { label: 'Score moyen', value: `${Math.round((current.overview?.avg_relevance ?? 0) * 100)}%`, key: 'avg_relevance', color: 'var(--va-warning)' },
    { label: 'Entités uniques', value: current.overview?.unique_entities ?? 0, key: 'unique_entities', color: 'var(--va-success)' },
    { label: 'Analysés', value: current.overview?.sentiments_total ?? 0, key: 'sentiments_total', color: 'var(--va-text-secondary)' },
  ];
  const sentiments = current.sentiments ?? { POSITIF: 0, NEGATIF: 0, NEUTRE: 0 };
  const total = sentiments.POSITIF + sentiments.NEGATIF + sentiments.NEUTRE;
  const periodStart = current.overview?.period_start ? new Date(current.overview.period_start).toLocaleDateString('fr-FR') : null;
  const periodEnd = current.overview?.period_end ? new Date(current.overview.period_end).toLocaleDateString('fr-FR') : null;

  return (
    <div className="rounded-2xl p-6" style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}>
      <div className="flex items-center justify-between mb-4 gap-4">
        <p className="text-xs font-bold uppercase tracking-widest" style={{ color: 'var(--va-text-muted)' }}>
          Statistiques {previous ? '(comparaison active)' : ''}
        </p>
        {periodStart && <p className="text-xs text-right" style={{ color: 'var(--va-text-muted)' }}>Calculé depuis {current.overview?.total_enriched ?? 0} items enrichis · {periodStart} → {periodEnd}</p>}
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
        {items.map(s => {
          const d = delta?.(s.key);
          return (
            <div key={s.key} className="rounded-xl p-4" style={{ background: 'var(--va-border)' }}>
              <p className="text-2xl font-bold" style={{ color: s.color }}>{s.value}</p>
              <p className="text-xs font-bold uppercase tracking-widest mt-1" style={{ color: 'var(--va-text-muted)' }}>{s.label}</p>
              {d && (
                <span className={`text-xs font-bold ${d.positive ? 'text-green-400' : 'text-red-400'}`}>
                  {d.positive ? '▲' : '▼'} {d.pct}%
                </span>
              )}
            </div>
          );
        })}
      </div>
      {total > 0 ? (
        <div>
          <p className="text-xs font-bold uppercase tracking-widest mb-2" style={{ color: 'var(--va-text-muted)' }}>Sentiments</p>
          <div className="flex h-4 rounded-full overflow-hidden">
            {sentiments.POSITIF > 0 && <div style={{ width: `${(sentiments.POSITIF / total) * 100}%`, background: '#34d399', minWidth: 4 }} title={`Positif: ${sentiments.POSITIF}`} />}
            {sentiments.NEUTRE > 0 && <div style={{ width: `${(sentiments.NEUTRE / total) * 100}%`, background: '#A19DAE', minWidth: 4 }} title={`Neutre: ${sentiments.NEUTRE}`} />}
            {sentiments.NEGATIF > 0 && <div style={{ width: `${(sentiments.NEGATIF / total) * 100}%`, background: '#ef4444', minWidth: 4 }} title={`Négatif: ${sentiments.NEGATIF}`} />}
          </div>
          <div className="flex gap-4 mt-1 text-xs" style={{ color: 'var(--va-text-muted)' }}>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-400 inline-block" /> Positif {sentiments.POSITIF}</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[var(--va-text-muted)] inline-block" /> Neutre {sentiments.NEUTRE}</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-red-400 inline-block" /> Négatif {sentiments.NEGATIF}</span>
          </div>
        </div>
      ) : <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Pas encore de sentiments sur la période.</p>}
    </div>
  );
}
