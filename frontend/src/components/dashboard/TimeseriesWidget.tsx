import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, Legend, BarChart, Bar } from 'recharts';

/* ─── Timeseries widget ─── */
export function TimeseriesWidget({ current }: { current: any }) {
  const ts = current?.timeseries || [];
  const topSources = current?.topSources || [];
  if (!ts.length && !topSources.length) return (
    <div className="rounded-2xl p-6" style={{ background: 'var(--va-surface)', border: '1px solid #D6CBFA' }}>
      <p className="text-xs font-bold uppercase tracking-widest mb-2" style={{ color: '#5F5880' }}>Évolution temporelle</p>
      <p className="text-xs" style={{ color: '#5F5880' }}>Pas assez de données enrichies pour afficher des séries temporelles.</p>
    </div>
  );
  return (
    <div className="rounded-2xl p-6" style={{ background: 'var(--va-surface)', border: '1px solid #D6CBFA' }}>
      <div className="flex items-center justify-between mb-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest" style={{ color: '#5F5880' }}>Évolution temporelle</p>
          <p className="text-xs mt-0.5" style={{ color: '#6E6794' }}>Volume enrichi et sentiment par jour — basé sur données DB réelles.</p>
        </div>
      </div>
      {ts.length > 0 && (
        <div className="h-64 mb-6">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={ts} margin={{ top: 5, right: 10, left: -20, bottom: 0 }}>
              <defs>
                <linearGradient id="gPos" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#34d399" stopOpacity={0.35}/><stop offset="95%" stopColor="#34d399" stopOpacity={0}/></linearGradient>
                <linearGradient id="gNeg" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#f87171" stopOpacity={0.25}/><stop offset="95%" stopColor="#f87171" stopOpacity={0}/></linearGradient>
                <linearGradient id="gNeu" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#C8AAFF" stopOpacity={0.2}/><stop offset="95%" stopColor="#C8AAFF" stopOpacity={0}/></linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#D6CBFA" />
              <XAxis dataKey="date" tick={{ fill: '#5F5880', fontSize: 12 }} tickFormatter={d => d.slice(5)} />
              <YAxis tick={{ fill: '#5F5880', fontSize: 12 }} allowDecimals={false} />
              <Tooltip contentStyle={{ background: '#111827', border: '1px solid #B9AEE3', borderRadius: 8, fontSize: 12 }} labelStyle={{ color: '#150A35' }} />
              <Legend wrapperStyle={{ fontSize: 12, color: '#4B2E9E' }} />
              <Area type="monotone" dataKey="POSITIF" name="Positif" stroke="#34d399" fill="url(#gPos)" strokeWidth={2} />
              <Area type="monotone" dataKey="NEUTRE" name="Neutre" stroke="#C8AAFF" fill="url(#gNeu)" strokeWidth={2} />
              <Area type="monotone" dataKey="NEGATIF" name="Négatif" stroke="#f87171" fill="url(#gNeg)" strokeWidth={2} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
      {topSources.length > 0 && (
        <div>
          <p className="text-xs font-bold uppercase tracking-widest mb-2" style={{ color: '#5F5880' }}>Top sources (items enrichis)</p>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={topSources} layout="vertical" margin={{ top: 0, right: 10, left: 10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#D6CBFA" />
                <XAxis type="number" tick={{ fill: '#5F5880', fontSize: 12 }} allowDecimals={false} />
                <YAxis type="category" dataKey="name" tick={{ fill: '#4B2E9E', fontSize: 12 }} width={120} />
                <Tooltip contentStyle={{ background: '#111827', border: '1px solid #B9AEE3', borderRadius: 8, fontSize: 12 }} />
                <Bar dataKey="count" name="Items" fill="#4B2E9E" radius={[0,4,4,0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}
