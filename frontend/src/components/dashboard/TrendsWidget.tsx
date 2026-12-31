
/* ─── Trends widget ─── */
export function TrendsWidget({ trends }: { trends: any }) {
  const hasData = trends?.trendingUp?.length || trends?.emerging?.length;

  const renderList = (items: any[], label: string, colorUp: boolean) => {
    if (!items?.length) return null;
    return (
      <div>
        <p className="text-xs font-bold uppercase tracking-widest mb-2" style={{ color: 'var(--va-text-muted)' }}>{label}</p>
        <div className="space-y-1.5">
          {items.slice(0, 5).map((t: any, i: number) => (
            <div key={i} className="flex items-center justify-between px-3 py-2 rounded-lg"
              style={{ background: 'var(--va-border)' }}>
              <span className="text-xs font-medium text-white truncate">{t.name}</span>
              <div className="flex items-center gap-2 shrink-0">
                <span className={`text-xs font-bold ${colorUp ? 'text-emerald-400' : 'text-red-400'}`}>
                  {t.variationPercent == null
                    ? '✦ nouveau'
                    : `${colorUp ? '▲' : '▼'} ${Math.abs(t.variationPercent)}%`}
                </span>
                <span className="text-xs" style={{ color: 'var(--va-text-muted)' }}>{t.currentFreq}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  if (!hasData) return (
    <div>
      <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Aucune tendance détectée sur la période récente.</p>
    </div>
  );

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-2">
      {renderList(trends.trendingUp, 'Tendances à la hausse', true)}
      {renderList(trends.emerging, 'Sujets émergents', true)}
      {renderList(trends.trendingDown, 'Tendances à la baisse', false)}
    </div>
  );
}
