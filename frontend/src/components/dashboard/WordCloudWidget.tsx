import { useState } from 'react';

/* ─── Thèmes et entités extraits par l'IA ─── */
export function WordCloudWidget({ words }: { words: { text: string; value: number; type?: 'TOPIC' | 'ENTITY' }[] }) {
  const [kind, setKind] = useState<'ALL' | 'TOPIC' | 'ENTITY'>('ALL');
  const filtered = (words ?? []).filter((word) => kind === 'ALL' || word.type === kind);
  const maxVal = Math.max(...filtered.map((word) => word.value), 1);
  const colors = ['#C8AAFF', '#34d399', '#fbbf24', '#B58DFF', '#f87171', '#22d3ee', '#f472b6', '#fb923c'];
  const filters: { value: typeof kind; label: string }[] = [
    { value: 'ALL', label: 'Tout' }, { value: 'TOPIC', label: 'Thèmes' }, { value: 'ENTITY', label: 'Entités' },
  ];

  return (
    <section className="rounded-2xl p-4 sm:p-6" aria-labelledby="concept-cloud-title" style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}>
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 mb-4">
        <div>
          <h2 id="concept-cloud-title" className="text-xs font-bold uppercase tracking-widest" style={{ color: 'var(--va-text)' }}>Thèmes & entités détectés</h2>
          <p className="text-xs mt-1" style={{ color: 'var(--va-text-muted)' }}>Concepts extraits par l’analyse IA dans les documents enrichis de la période.</p>
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrer les concepts">
          {filters.map((filter) => (
            <button key={filter.value} type="button" aria-pressed={kind === filter.value} onClick={() => setKind(filter.value)}
              className="text-xs px-3 py-1.5 rounded-lg border"
              style={kind === filter.value ? { background: 'rgba(165,119,255,0.2)', borderColor: '#A577FF', color: 'var(--va-text)' } : { background: 'var(--va-surface-sunken)', borderColor: 'var(--va-border)', color: 'var(--va-text-secondary)' }}>
              {filter.label}
            </button>
          ))}
        </div>
      </div>
      {filtered.length === 0 ? (
        <div className="rounded-xl px-4 py-10 text-center" style={{ background: 'var(--va-surface-sunken)', border: '1px dashed var(--va-border)' }}>
          <p className="text-sm font-semibold" style={{ color: 'var(--va-text)' }}>{words?.length ? 'Aucun résultat pour ce filtre' : 'Aucun concept à afficher'}</p>
          <p className="text-xs mt-1 max-w-lg mx-auto" style={{ color: 'var(--va-text-muted)' }}>
            {words?.length ? 'Essayez un autre type de concept.' : 'Les thèmes et entités apparaîtront après l’enrichissement IA des documents de la période.'}
          </p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-xs" style={{ color: 'var(--va-text-muted)' }}>
            <span>{filtered.length} concept(s) · {Math.min(filtered.length, 40)} dans le nuage</span>
            <span>Taille = nombre de documents</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2 p-4 sm:p-6 min-h-[180px] sm:min-h-[220px] rounded-xl" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}>
            {filtered.slice(0, 40).map((word, index) => {
              const ratio = word.value / maxVal;
              return <span key={`${word.type ?? 'UNKNOWN'}:${word.text}`} className="inline-block rounded-md px-1 py-0.5 transition hover:opacity-80"
                style={{ fontSize: `${0.72 + ratio * 1.3}rem`, color: colors[index % colors.length], fontWeight: ratio > 0.5 ? 700 : 500, opacity: 0.72 + ratio * 0.28, lineHeight: 1.35 }}
                title={`${word.type === 'TOPIC' ? 'Thème' : word.type === 'ENTITY' ? 'Entité' : 'Concept'} · ${word.value} document(s)`}>{word.text}</span>;
            })}
          </div>
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-2">
            {filtered.slice(0, 6).map((word) => (
              <div key={`${word.type ?? 'UNKNOWN'}:${word.text}`} className="flex items-center gap-3 min-w-0">
                <span className="text-xs font-medium flex-1 truncate" style={{ color: 'var(--va-text)' }} title={word.text}>{word.text}</span>
                <span className="text-xs shrink-0 px-2 py-1 rounded-md" style={{ background: 'var(--va-surface-sunken)', color: 'var(--va-text-secondary)' }}>{word.type === 'TOPIC' ? 'Thème' : word.type === 'ENTITY' ? 'Entité' : 'Concept'}</span>
                <span className="text-xs font-bold w-12 text-right" style={{ color: 'var(--va-text)' }}>{word.value} doc.</span>
              </div>
            ))}
          </div>
          <p className="mt-4 pt-3 text-xs leading-relaxed" style={{ color: 'var(--va-text-muted)', borderTop: '1px solid var(--va-border)' }}>
            Mesure : nombre de documents enrichis distincts où le concept a été extrait. Thèmes et entités restent séparés, même avec le même libellé; ce n’est pas un nombre d’occurrences lexicales.
          </p>
        </>
      )}
    </section>
  );
}
