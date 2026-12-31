
/* ─── Signal detail modal ─── */
export function SignalDetailModal({ signal, explanation, explaining, onClose, onExplain }: {
  signal: any; explanation: string; explaining: boolean; onClose: () => void; onExplain: () => void;
}) {
  const score = Math.round((signal.score || 0) * 100);
  const metrics = [
    { key: 'N', label: 'Nouveauté', desc: 'Apparition récente du sujet/entité', value: signal.novelty_score, color: 'var(--va-accent-text)', weight: '30%' },
    { key: 'C', label: 'Croissance', desc: 'Hausse des mentions vs période précédente', value: signal.growth_score, color: 'var(--va-success)', weight: '30%' },
    { key: 'S', label: 'Sources croisées', desc: 'Présence sur plusieurs sources distinctes', value: signal.cross_source_score, color: 'var(--va-warning)', weight: '25%' },
    { key: 'F', label: 'Fréquence', desc: 'Volume de mentions dans la période courante', value: signal.frequency_score, color: 'var(--va-text-secondary)', weight: '15%' },
  ];
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.6)' }} onClick={onClose}>
      <div className="w-full max-w-2xl max-h-[90vh] overflow-auto rounded-2xl p-6" style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border-strong)' }} onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 mb-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest" style={{ color: 'var(--va-text-muted)' }}>Détail signal faible</p>
            <h3 className="text-xl font-bold text-white mt-1">{signal.entity_name}</h3>
            <p className="text-xs mt-1" style={{ color: 'var(--va-text-secondary)' }}>
              {signal.entity_type === 'ENTITY' ? 'Entité' : 'Sujet'} · {signal.source_count} source(s) · {signal.mention_count} mention(s)
            </p>
          </div>
          <div className="flex items-center gap-3">
            <div className="w-14 h-14 rounded-xl flex items-center justify-center text-lg font-bold text-white"
              style={{ background: score >= 70 ? '#ef4444' : score >= 50 ? '#f59e0b' : '#A577FF' }}>
              {score}
            </div>
            <button onClick={onClose} className="text-sm px-2 py-1 rounded-lg" style={{ color: 'var(--va-text-secondary)', background: 'var(--va-border)' }}>✕</button>
          </div>
        </div>

        <div className="rounded-xl p-4 mb-4" style={{ background: 'var(--va-border)' }}>
          <p className="text-xs font-semibold mb-2" style={{ color: 'var(--va-text-secondary)' }}>Calcul heuristique (non LLM)</p>
          <p className="text-xs mb-3" style={{ color: 'var(--va-text-muted)' }}>
            Score global = N×30% + C×30% + S×25% + F×15%. Fenêtres : 14j courant, 14–60j précédent, lookback 90j. Ce n’est pas une vérité métier.
          </p>
          <div className="space-y-2">
            {metrics.map(m => {
              const v10 = Math.round((m.value || 0) * 10);
              return (
                <div key={m.key}>
                  <div className="flex justify-between text-xs mb-1">
                    <span style={{ color: m.color }}><b>{m.key}</b> — {m.label} <span style={{ color: 'var(--va-text-muted)' }}>({m.weight})</span></span>
                    <span style={{ color: 'var(--va-text)' }}>{v10}/10</span>
                  </div>
                  <div className="h-2 rounded-full overflow-hidden" style={{ background: '#0f1722' }}>
                    <div className="h-full rounded-full" style={{ width: `${v10 * 10}%`, background: m.color }} />
                  </div>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--va-text-muted)' }}>{m.desc}</p>
                </div>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 mb-4 text-xs">
          <div className="rounded-xl p-3" style={{ background: 'var(--va-border)' }}>
            <p style={{ color: 'var(--va-text-muted)' }}>Explication heuristique</p>
            <p className="text-white mt-1">{signal.explanation || '—'}</p>
          </div>
          <div className="rounded-xl p-3" style={{ background: 'var(--va-border)' }}>
            <p style={{ color: 'var(--va-text-muted)' }}>Période / détection</p>
            <p className="text-white mt-1">Premier vu: {signal.first_seen_at ? new Date(signal.first_seen_at).toLocaleDateString('fr-FR') : '—'}</p>
            <p className="text-white">Dernier vu: {signal.last_seen_at ? new Date(signal.last_seen_at).toLocaleDateString('fr-FR') : '—'}</p>
          </div>
        </div>

        <div className="rounded-xl p-4" style={{ background: 'var(--va-border)', border: '1px solid rgba(167,139,250,0.25)' }}>
          <div className="flex items-center justify-between mb-3">
            <div>
              <p className="text-xs font-semibold text-white">Explication IA (Mistral/Groq/Ollama via Copilot)</p>
              <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>L'IA interprète les métriques calculées ; elle ne remplace pas la validation métier.</p>
            </div>
            <button onClick={onExplain} disabled={explaining}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-40"
              style={{ background: 'var(--gradient-soft)', color: 'white' }}>
              {explaining ? 'Analyse...' : 'Expliquer avec l’IA'}
            </button>
          </div>
          {explanation ? (
            <pre className="text-xs whitespace-pre-wrap leading-relaxed" style={{ color: 'var(--va-text)', fontFamily: 'inherit' }}>{explanation}</pre>
          ) : (
            <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Cliquez sur “Expliquer avec l’IA” pour obtenir une interprétation contextualisée.</p>
          )}
        </div>
      </div>
    </div>
  );
}
