import { useQuery } from '@tanstack/react-query';
import { decisionService } from '../services/api';

export default function PipelineStatusPanel({ projectId }: { projectId: string }) {
  const { data, isError } = useQuery({
    queryKey: ['pipeline-status', projectId],
    queryFn: () => decisionService.getPipelineStatus(projectId).then((r) => r.data),
  });

  if (isError) return <p className="text-sm text-slate-400">État de la chaîne indisponible.</p>;
  if (!data) return null;

  return (
    <section className="rounded-xl p-4" style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}>
      <h3 className="text-sm font-semibold text-white mb-3">De la collecte à l’action</h3>
      <ol className="flex flex-wrap gap-2 mb-3">
        {data.stages.map((stage: any) => (
          <li key={stage.key} className="rounded-lg px-3 py-2" style={{ border: '1px solid var(--va-border)' }}>
            <p className="text-xs text-slate-400">{stage.label}</p>
            <p className="text-lg font-semibold text-white">{stage.total}</p>
            {stage.pending > 0 && (
              <p className="text-xs" style={{ color: 'var(--va-warning)' }}>{stage.pending} {stage.pendingLabel}</p>
            )}
          </li>
        ))}
      </ol>
      <p className="text-sm" style={{ color: 'var(--va-text-secondary)' }}>
        {data.next_steps.length ? `Prochaine étape : ${data.next_steps[0].message}` : 'Aucune action en attente.'}
      </p>
    </section>
  );
}
