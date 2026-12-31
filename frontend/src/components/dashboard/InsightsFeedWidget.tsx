import { formatQcv } from '../../utils/qcv';

/* ─── Insights Feed widget ─── */
export function InsightsFeedWidget({ insights, anomalies }: { insights: any[]; anomalies: any[] }) {
  const TYPE_CFG: Record<string, { label: string; color: string }> = {
    TREND: { label: 'Tendance', color: 'var(--va-accent-text)' },
    ANOMALY: { label: 'Anomalie', color: '#ef4444' },
    COMPETITOR: { label: 'Concurrentiel', color: '#f59e0b' },
    HYPOTHESIS: { label: 'Hypothèse', color: 'var(--va-accent-text)' },
    WEAK_SIGNAL: { label: 'Signal faible', color: '#0E7490' },
    STRATEGIC: { label: 'Stratégique', color: '#f59e0b' },
  };

  const allItems = [
    ...anomalies.map((a: any, i: number) => ({
      id: `anomaly-${i}`,
      type: 'ANOMALY',
      title: a.title,
      description: a.description,
      severity: a.severity,
      created_at: a.date,
      is_read: false,
    })),
    ...insights,
  ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  if (allItems.length === 0) return (
    <div className="rounded-2xl p-6" style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}>
      <p className="text-xs font-bold uppercase tracking-widest mb-3" style={{ color: 'var(--va-text-muted)' }}>Flux d'insights</p>
      <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Aucun insight pour le moment.</p>
    </div>
  );

  return (
    <div className="rounded-2xl p-6" style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}>
      <p className="text-xs font-bold uppercase tracking-widest mb-4" style={{ color: 'var(--va-text-muted)' }}>
        Flux d'insights ({allItems.length})
      </p>
      <p className="mb-3 text-xs" style={{ color: 'var(--va-text-muted)' }}>Éléments les plus récents du projet, sans filtre de période.</p>
      <div className="space-y-2 max-h-[400px] overflow-y-auto pr-1">
        {allItems.slice(0, 20).map((item: any) => {
          const cfg = TYPE_CFG[item.type] || { label: item.type, color: 'var(--va-text-muted)' };
          return (
            <div key={item.id} className="rounded-xl p-3 transition hover:opacity-90"
              style={{ background: 'var(--va-border)', border: '1px solid var(--va-border-strong)' }}>
              <div className="flex items-start gap-3">
                <span className="text-xs font-bold px-2 py-0.5 rounded shrink-0 mt-0.5"
                  style={{ background: `${cfg.color}20`, color: cfg.color }}>
                  {cfg.label}
                </span>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-white">{item.title}</p>
                  <p className="text-xs mt-1 leading-relaxed" style={{ color: 'var(--va-text-secondary)' }}>
                    {item.description}
                  </p>
                  <div className="flex items-center gap-3 mt-1.5">
                    {item.type === 'ANOMALY' ? (
                      <span className="text-xs font-medium" style={{ color: 'var(--va-text-muted)' }}>Gravité calculée : {item.severity ?? 'non classée'}</span>
                    ) : item.type === 'HYPOTHESIS' ? (
                      <span className="text-xs font-medium" style={{ color: 'var(--va-text-muted)' }}>
                        QCV {formatQcv(item.metadata?.weightedScore)} ·{' '}
                        {item.metadata?.exploitableEvidenceCount ?? 0} preuve(s) exploitable(s)
                      </span>
                    ) : (
                      <span className="text-xs font-medium" style={{ color: 'var(--va-text-muted)' }}>
                        Confiance : {item.metadata?.confidence_assessment?.level?.toLowerCase() ?? (item.confidence ? `${Math.round(item.confidence * 100)} %` : 'non calculée')}
                      </span>
                    )}
                    <span className="text-xs" style={{ color: 'var(--va-text-muted)' }}>
                      {new Date(item.created_at).toLocaleDateString('fr-FR')}
                    </span>
                    {item.severity && (
                      <span className={`text-xs font-bold ${
                        item.severity === 'HIGH' ? 'text-red-400' : item.severity === 'MEDIUM' ? 'text-yellow-400' : 'text-[var(--va-text-secondary)]'
                      }`}>
                        {item.severity}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
