/**
 * Panneau « Signaux faibles & tendances » : affiche les signaux faibles
 * persistés (nouveauté, croissance, multi-sources, fréquence) et permet de
 * relancer la détection côté backend.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatApiError, insightService } from '../services/api';

function formatDate(value?: string | null) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export default function WeakSignalsPanel({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const { data: signals = [], isLoading, isError, refetch } = useQuery({
    queryKey: ['weak-signals', projectId],
    queryFn: () => insightService.getWeakSignals(projectId).then((r) => r.data),
    enabled: !!projectId,
  });

  const { data: matrix = [] } = useQuery({
    queryKey: ['weak-signal-matrix', projectId],
    queryFn: () => insightService.getWeakSignalMatrix(projectId).then((r) => r.data),
    enabled: !!projectId,
  });
  const assessments = new Map<string, any>((matrix as any[]).map((m) => [m.signal_id, m]));

  const { data: trends = [] } = useQuery({
    queryKey: ['trend-history', projectId],
    queryFn: () => insightService.getTrendHistory(projectId, 90).then((r) => r.data),
    enabled: !!projectId,
  });

  const detectMutation = useMutation({
    mutationFn: async () => {
      const [sigRes, trendRes] = await Promise.all([
        insightService.detectWeakSignals(projectId),
        insightService.detectTrends(projectId),
      ]);
      return {
        signalsCount: Array.isArray(sigRes.data) ? sigRes.data.length : 0,
        emergingCount: trendRes.data?.emerging?.length ?? 0,
      };
    },
    onSuccess: ({ signalsCount, emergingCount }) => {
      setNotice({
        type: 'ok',
        text: `Détection terminée : ${signalsCount} signal(aux) faible(s) évalué(s), ${emergingCount} sujet(s) émergent(s).`,
      });
      queryClient.invalidateQueries({ queryKey: ['weak-signals', projectId] });
      queryClient.invalidateQueries({ queryKey: ['weak-signal-matrix', projectId] });
      queryClient.invalidateQueries({ queryKey: ['trend-history', projectId] });
    },
    onError: (err) => setNotice({ type: 'err', text: formatApiError(err, 'Échec de la détection.') }),
  });

  // Dédoublonner les tendances les plus récentes.
  const latestTrends: any[] = [];
  const seenTrend = new Set<string>();
  for (let i = (trends as any[]).length - 1; i >= 0; i--) {
    const t = (trends as any[])[i];
    const key = `${t.entity_type}:${t.entity_name}`;
    if (!seenTrend.has(key)) {
      seenTrend.add(key);
      latestTrends.push(t);
    }
  }
  latestTrends.sort((a, b) => (b.frequency ?? 0) - (a.frequency ?? 0));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-white">Signaux faibles et tendances</h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--va-text-secondary)' }}>
            Score heuristique séparé (nouveauté 30% · croissance 30% · multi-sources 25% · fréquence 15%). Historique conservé.
          </p>
        </div>
        <button
          type="button"
          onClick={() => detectMutation.mutate()}
          disabled={detectMutation.isPending}
          className="text-xs font-semibold px-4 py-2 rounded-lg cursor-pointer disabled:opacity-60"
          style={{ background: '#A577FF', color: 'white' }}
        >
          {detectMutation.isPending ? 'Détection en cours…' : 'Détecter signaux & tendances'}
        </button>
      </div>

      {notice && (
        <p className="text-xs px-3.5 py-2.5 rounded-lg border"
          style={{
            background: notice.type === 'err' ? 'rgba(239,68,68,0.1)' : 'rgba(16,185,129,0.08)',
            color: notice.type === 'err' ? 'var(--va-danger)' : 'var(--va-success)',
            borderColor: notice.type === 'err' ? 'rgba(239,68,68,0.28)' : 'rgba(16,185,129,0.25)',
          }}>
          {notice.text}
        </p>
      )}

      {isLoading ? (
        <p className="text-xs py-10 text-center" style={{ color: 'var(--va-text-muted)' }}>Chargement des signaux faibles…</p>
      ) : isError ? (
        <div className="text-center py-10">
          <p className="text-xs mb-2" style={{ color: 'var(--va-danger)' }}>Impossible de charger les signaux faibles.</p>
          <button onClick={() => refetch()} className="text-xs px-3 py-1.5 rounded-lg border cursor-pointer"
            style={{ color: 'var(--va-text-secondary)', borderColor: 'var(--va-border)' }}>Réessayer</button>
        </div>
      ) : (signals as any[]).length === 0 ? (
        <div className="rounded-xl p-10 text-center border" style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)' }}>
          <p className="text-sm font-medium text-[var(--va-text)]">Aucun signal faible détecté</p>
          <p className="text-xs mt-1" style={{ color: 'var(--va-text-muted)' }}>
            Lancez la détection après avoir enrichi les documents du projet.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {(signals as any[]).map((s) => (
            <div key={s.id} className="rounded-xl p-4 border" style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)' }}>
              <div className="flex items-start justify-between gap-2 mb-1.5">
                <div className="min-w-0">
                  <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full mr-2"
                    style={{ background: 'rgba(56,189,248,0.12)', color: 'var(--va-text-secondary)' }}>
                    {s.entity_type}
                  </span>
                  <span className="text-sm font-semibold text-white">{s.entity_name}</span>
                  {s.stale_since && (
                    <span className="text-[10px] ml-2" style={{ color: 'var(--va-warning)' }}>
                      Non redétecté depuis le {formatDate(s.stale_since)}
                    </span>
                  )}
                </div>
                <span className="text-base font-bold shrink-0" style={{ color: 'var(--va-text-secondary)' }}>
                  {Number(s.score ?? 0).toFixed(2)}
                </span>
              </div>
              {assessments.has(s.id) && (
                <p className="text-xs mb-2" style={{ color: 'var(--va-warning)' }}
                  title={assessments.get(s.id).confidence.reasons.join(' ; ')}>
                  Confiance : {assessments.get(s.id).confidence.level.replaceAll('_', ' ')} · Orientation :{' '}
                  {assessments.get(s.id).orientation.replaceAll('_', ' ').toLowerCase()}
                </p>
              )}
              {s.explanation && (
                <p className="text-xs mb-3 leading-relaxed" style={{ color: 'var(--va-text-secondary)' }}>{s.explanation}</p>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3">
                {[
                  { label: 'Nouveauté', value: s.novelty_score ?? 0, color: 'var(--va-text-secondary)' },
                  { label: 'Croissance', value: s.growth_score ?? 0, color: 'var(--va-success)' },
                  { label: 'Sources indép.', value: s.cross_source_score ?? 0, color: 'var(--va-warning)' },
                  { label: 'Fréquence', value: s.frequency_score ?? 0, color: 'var(--va-text-secondary)' },
                ].map((metric) => (
                  <div key={metric.label}>
                    <div className="flex justify-between text-[10px] mb-1" style={{ color: 'var(--va-text-secondary)' }}>
                      <span>{metric.label}</span>
                      <span>{Math.round(metric.value * 100)}%</span>
                    </div>
                    <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--va-border)' }}>
                      <div className="h-full rounded-full" style={{ width: `${Math.round(metric.value * 100)}%`, background: metric.color }} />
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-[11px]" style={{ color: 'var(--va-text-muted)' }}>
                {s.mention_count ?? 0} mention(s) · {s.source_count ?? 0} source(s) · vu du {formatDate(s.first_seen_at)} au {formatDate(s.last_seen_at)}
              </p>
            </div>
          ))}
        </div>
      )}

      {latestTrends.length > 0 && (
        <div className="rounded-xl p-5 border" style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)' }}>
          <h3 className="text-xs font-bold uppercase tracking-widest mb-3" style={{ color: 'var(--va-text-muted)' }}>
            Principales tendances suivies ({latestTrends.length})
          </h3>
          <div className="flex flex-wrap gap-2">
            {latestTrends.slice(0, 18).map((t) => (
              <span key={`${t.entity_type}:${t.entity_name}`} className="text-xs px-3 py-1 rounded-full border"
                style={{ background: 'var(--va-canvas)', borderColor: 'var(--va-border)', color: 'var(--va-text)' }}>
                {t.entity_name} · <strong style={{ color: 'var(--va-text-secondary)' }}>{t.frequency}</strong> occ. ({t.source_count} src)
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
