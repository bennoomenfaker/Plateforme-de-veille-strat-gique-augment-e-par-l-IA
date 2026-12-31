import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { insightService, formatApiError } from '../services/api';

const DECISION: Record<string, string> = { KEEP: 'retenir', REVIEW: 'garder en revue', EXCLUDE: 'exclure' };

/** Avis consultatif : la décision reste celle des boutons humains. */
export default function AiSecondOpinion({ projectId, qualificationId }: { projectId: string; qualificationId: string }) {
  const client = useQueryClient();
  const key = ['qualification-ai', projectId, qualificationId];
  const { data } = useQuery({
    queryKey: key,
    queryFn: () => insightService.getQualificationAiOpinion(projectId, qualificationId).then((r) => r.data || null),
  });
  const ask = useMutation({
    mutationFn: () => insightService.askQualificationAiOpinion(projectId, qualificationId),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  });

  return (
    <div className="mt-3 rounded-xl p-3 text-xs space-y-2" style={{ border: '1px solid var(--va-border)', color: 'var(--va-text)' }}>
      {data && (
        <>
          <p className="font-bold">
            Avis de l’IA : {DECISION[data.proposed_decision]} (confiance annoncée par le modèle {Math.round(data.confidence * 100)} %)
          </p>
          <p>{data.justification}</p>
          {data.citations.map((c: string) => <p key={c} className="pl-2">« {c} »</p>)}
          <p style={{ color: 'var(--va-text-muted)' }}>Proposition seulement : c’est vous qui décidez.</p>
        </>
      )}
      {ask.isError && <p role="alert" style={{ color: 'var(--va-danger)' }}>{formatApiError(ask.error, 'Avis indisponible.')}</p>}
      <button
        type="button"
        disabled={ask.isPending}
        onClick={() => ask.mutate()}
        className="font-semibold px-4 py-2 rounded-lg disabled:opacity-60"
        style={{ background: '#6D3FD9', color: '#FFFFFF' }}
      >
        {ask.isPending ? 'Analyse en cours…' : data ? 'Redemander un avis' : 'Demander un second avis à l’IA'}
      </button>
    </div>
  );
}
