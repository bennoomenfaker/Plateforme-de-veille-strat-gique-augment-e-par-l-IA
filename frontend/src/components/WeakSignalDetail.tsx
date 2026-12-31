import { useQuery } from '@tanstack/react-query';
import { insightService, formatApiError } from '../services/api';

/** Pourquoi ce signal : composantes du score, confiance, sources et preuves. */
export default function WeakSignalDetail({ projectId, signal }: { projectId: string; signal: any }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ['weak-signal-provenance', projectId, signal.id],
    queryFn: () => insightService.getWeakSignalProvenance(projectId, signal.id).then((r) => r.data),
  });
  if (isLoading) return <p className="text-xs">Chargement du détail…</p>;
  if (error) return <p className="text-xs" role="alert">{formatApiError(error, 'Détail indisponible.')}</p>;

  const parts = [
    ['Nouveauté', signal.novelty_score, 0.3],
    ['Croissance', signal.growth_score, 0.3],
    ['Sources indépendantes', signal.cross_source_score, 0.25],
    ['Fréquence', signal.frequency_score, 0.15],
  ] as const;

  return (
    <div className="text-xs space-y-3 pt-3 border-t" style={{ borderColor: 'var(--va-border)', color: 'var(--va-text)' }}>
      <div>
        <h4 className="font-bold">Pourquoi un signal faible</h4>
        <p>Phénomène émergent, score {signal.score} (seuil de détection 0,30). Ce n’est pas encore une tendance confirmée.</p>
        <ul>
          {parts.map(([label, value, weight]) => (
            <li key={label}>{label} : {value} × {weight}</li>
          ))}
        </ul>
      </div>
      <div>
        <h4 className="font-bold">Confiance : {data.confidence.level.replaceAll('_', ' ')}</h4>
        <p>{data.confidence.reasons.join(' ; ')}.</p>
        <p>Orientation : {data.orientation.replaceAll('_', ' ').toLowerCase()}</p>
      </div>
      <div>
        <h4 className="font-bold">Documents ({data.documents.length})</h4>
        {data.documents.map((d: any) => (
          <div key={d.processed_item_id} className="py-2 border-t" style={{ borderColor: 'var(--va-border)' }}>
            <p className="font-semibold">
              {d.url && /^https?:/i.test(d.url)
                ? <a href={d.url} target="_blank" rel="noreferrer" style={{ color: 'var(--va-accent-text)' }}>{d.title || d.url}</a>
                : d.title || 'Document sans titre'}
            </p>
            <p>Source : {d.source_name || 'inconnue'}, fiabilité {d.source_reliability.grade}, {d.craap ? 'évaluation CRAAP disponible' : 'pas d’évaluation CRAAP'}.</p>
            {d.evidence.map((e: any) => <p key={e.id} className="pl-2">« {e.quote} »</p>)}
          </div>
        ))}
        {data.limitations.map((l: string) => <p key={l} style={{ color: 'var(--va-warning)' }}>{l}</p>)}
      </div>
    </div>
  );
}
