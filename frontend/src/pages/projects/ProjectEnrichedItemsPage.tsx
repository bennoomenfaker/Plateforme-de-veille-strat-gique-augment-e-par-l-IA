import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import Layout from '../../components/layout/Layout';
import { aiEnrichmentService, processingService } from '../../services/api';
import type { EnrichedItem, HypothesisImpact, AiEnrichmentStats } from '../../types';

// ─── Config impact ────────────────────────────────────────────────────────────

const IMPACT_CFG: Record<HypothesisImpact, {
  label: string; color: string; bg: string; border: string; icon: string;
}> = {
  OPEN:                { label: 'Ouverte',           color: 'var(--va-text-secondary)', bg: 'rgba(107,114,128,0.1)', border: 'rgba(107,114,128,0.2)', icon: '○' },
  PARTIALLY_SUPPORTED: { label: 'Part. supportée',   color: 'var(--va-warning)', bg: 'rgba(251,191,36,0.1)',  border: 'rgba(251,191,36,0.2)',  icon: '◑' },
  SUPPORTED:           { label: 'Supportée',         color: 'var(--va-success)', bg: 'rgba(16,185,129,0.1)', border: 'rgba(16,185,129,0.2)', icon: '●' },
  CONTRADICTED:        { label: 'Contredite',        color: 'var(--va-danger)', bg: 'rgba(239,68,68,0.1)',  border: 'rgba(239,68,68,0.2)',  icon: '✕' },
  NEEDS_MORE_RESEARCH: { label: 'À approfondir',     color: 'var(--va-accent-text)', bg: 'rgba(165,119,255,0.1)', border: 'rgba(165,119,255,0.2)', icon: '?' },
};

const SENTIMENT_COLORS: Record<string, { color: string; bg: string; emoji: string }> = {
  POSITIVE: { color: 'var(--va-success)', bg: 'rgba(16,185,129,0.1)',  emoji: '😊' },
  POSITIF:  { color: 'var(--va-success)', bg: 'rgba(16,185,129,0.1)',  emoji: '😊' },
  NEGATIVE: { color: 'var(--va-danger)', bg: 'rgba(239,68,68,0.1)',   emoji: '😟' },
  NEGATIF:  { color: 'var(--va-danger)', bg: 'rgba(239,68,68,0.1)',   emoji: '😟' },
  NEUTRAL:  { color: 'var(--va-text-secondary)', bg: 'rgba(107,114,128,0.1)', emoji: '😐' },
  NEUTRE:   { color: 'var(--va-text-secondary)', bg: 'rgba(107,114,128,0.1)', emoji: '😐' },
};

// ─── Sous-composants ──────────────────────────────────────────────────────────

function ImpactBadge({ impact }: { impact: HypothesisImpact }) {
  const c = IMPACT_CFG[impact] ?? IMPACT_CFG.OPEN;
  return (
    <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap"
      style={{ background: c.bg, color: c.color, border: `1px solid ${c.border}` }}>
      {c.icon} {c.label}
    </span>
  );
}

function ScoreBar({ value, color, label }: { value: number; color: string; label?: string }) {
  const pct = Math.min(100, Math.round((value ?? 0) * 100));
  return (
    <div>
      {label && <p className="text-[10px] font-semibold mb-1" style={{ color: 'var(--va-text-muted)' }}>{label}</p>}
      <div className="flex items-center gap-2">
        <div className="flex-1 h-1.5 rounded-full" style={{ background: 'var(--va-border)' }}>
          <div className="h-1.5 rounded-full transition-all duration-500"
            style={{ width: `${pct}%`, background: color }} />
        </div>
        <span className="text-xs font-bold w-8 text-right" style={{ color }}>{pct}%</span>
      </div>
    </div>
  );
}

// ─── Modal détail ─────────────────────────────────────────────────────────────

function EnrichedItemModal({ item, onClose }: { item: EnrichedItem; onClose: () => void }) {
  const sentKey = item.sentiment?.toUpperCase() ?? '';
  const sent    = SENTIMENT_COLORS[sentKey];

  const toArray = (data: unknown): string[] => {
    if (!data) return [];
    if (Array.isArray(data)) return data.map(String);
    if (typeof data === 'object') return Object.values(data as Record<string, unknown>).flat().map(String);
    return [String(data)];
  };

  const entities = toArray(item.entities);
  const topics   = toArray(item.topics);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(4px)' }}
      onClick={onClose}>
      <div onClick={e => e.stopPropagation()}
        style={{
          background: 'var(--va-surface)', border: '1px solid var(--va-border)',
          borderRadius: '1.25rem', maxWidth: '700px', width: '100%',
          maxHeight: '85vh', overflow: 'auto',
        }}>

        {/* Header modal */}
        <div className="px-6 py-5 flex items-start justify-between"
          style={{ background: 'var(--gradient-soft)',
                   borderRadius: '1.25rem 1.25rem 0 0' }}>
          <div className="flex-1 pr-4">
            <p className="text-xs font-bold uppercase tracking-widest mb-1"
              style={{ color: 'rgba(255,255,255,0.5)' }}>Insight IA</p>
            <h2 className="text-base font-bold text-white leading-snug">
              {item.processed_item?.title ?? 'Sans titre'}
            </h2>
          </div>
          <button onClick={onClose} className="text-2xl leading-none"
            style={{ color: 'rgba(255,255,255,0.6)' }}>×</button>
        </div>

        <div className="p-6 space-y-5">
          {/* Badges */}
          <div className="flex flex-wrap gap-2">
            <ImpactBadge impact={item.hypothesis_impact} />
            {item.sentiment && sent && (
              <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full"
                style={{ background: sent.bg, color: sent.color, border: `1px solid ${sent.color}40` }}>
                {sent.emoji} {item.sentiment}
              </span>
            )}
            {item.model_used && (
              <span className="text-[10px] px-2.5 py-0.5 rounded-full"
                style={{ background: 'rgba(165,119,255,0.1)', color: 'var(--va-text-secondary)',
                         border: '1px solid rgba(165,119,255,0.2)' }}>
                {item.model_used}
              </span>
            )}
          </div>

          {/* Scores */}
          <div className="grid grid-cols-2 gap-4">
            <div style={{ background: 'var(--va-surface-sunken)', borderRadius: '0.75rem', padding: '1rem' }}>
              <ScoreBar value={item.relevance_score ?? 0} color="#047857" label="Pertinence" />
            </div>
            <div style={{ background: 'var(--va-surface-sunken)', borderRadius: '0.75rem', padding: '1rem' }}>
              <ScoreBar value={item.confidence_score ?? 0} color="#4B2E9E" label="Confiance LLM" />
            </div>
          </div>

          {/* Résumé */}
          {item.summary && (
            <div>
              <p className="text-xs font-bold uppercase tracking-widest mb-2"
                style={{ color: 'var(--va-text-muted)' }}>Résumé automatique</p>
              <div style={{ background: 'var(--va-surface-sunken)', borderRadius: '0.75rem', padding: '1rem' }}>
                <p className="text-sm leading-relaxed" style={{ color: 'var(--va-text)' }}>{item.summary}</p>
              </div>
            </div>
          )}

          {/* Réponse */}
          {item.answer && (
            <div>
              <p className="text-xs font-bold uppercase tracking-widest mb-2"
                style={{ color: 'var(--va-text-muted)' }}>Réponse au plan de collecte</p>
              <div style={{ background: 'rgba(165,119,255,0.05)',
                            border: '1px solid rgba(165,119,255,0.2)',
                            borderRadius: '0.75rem', padding: '1rem' }}>
                <p className="text-sm leading-relaxed" style={{ color: 'var(--va-text)' }}>{item.answer}</p>
              </div>
            </div>
          )}

          {/* Entités + Topics */}
          {(entities.length > 0 || topics.length > 0) && (
            <div className="grid grid-cols-2 gap-4">
              {entities.length > 0 && (
                <div>
                  <p className="text-xs font-bold uppercase tracking-widest mb-2"
                    style={{ color: 'var(--va-text-muted)' }}>Entités</p>
                  <div className="flex flex-wrap gap-1.5">
                    {entities.slice(0, 10).map((e, i) => (
                      <span key={i} className="text-xs px-2 py-0.5 rounded-lg"
                        style={{ background: 'rgba(251,191,36,0.1)', color: 'var(--va-warning)',
                                 border: '1px solid rgba(251,191,36,0.2)' }}>
                        {e}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {topics.length > 0 && (
                <div>
                  <p className="text-xs font-bold uppercase tracking-widest mb-2"
                    style={{ color: 'var(--va-text-muted)' }}>Thèmes</p>
                  <div className="flex flex-wrap gap-1.5">
                    {topics.slice(0, 10).map((t, i) => (
                      <span key={i} className="text-xs px-2 py-0.5 rounded-lg"
                        style={{ background: 'rgba(165,119,255,0.1)', color: 'var(--va-text-secondary)',
                                 border: '1px solid rgba(165,119,255,0.2)' }}>
                        {t}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Méta */}
          <div className="grid grid-cols-2 gap-y-1.5 text-xs pt-4"
            style={{ color: 'var(--va-text-muted)', borderTop: '1px solid var(--va-border)' }}>
            <span>Enrichi : {item.enriched_at
              ? new Date(item.enriched_at).toLocaleDateString('fr-FR', {
                  day: '2-digit', month: '2-digit', year: 'numeric',
                  hour: '2-digit', minute: '2-digit',
                })
              : '—'}</span>
            <span>Prompt v{item.prompt_version ?? '—'}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Page principale ──────────────────────────────────────────────────────────

export default function ProjectEnrichedItemsPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const queryClient = useQueryClient();

  const [page, setPage]           = useState(1);
  const [notification, setNotification] = useState<{type:'success'|'error'; msg:string}|null>(null);
  const [impactFilter, setImpact] = useState('');
  const [selectedItem, setSelected] = useState<EnrichedItem | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [jobProgress, setJobProgress] = useState<{ processed: number; total: number; skipped: number; failed: number } | null>(null);
  const [pollTrigger, setPollTrigger] = useState(0);
  const [showAttempts, setShowAttempts] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const LIMIT = 20;

  // ── Queries ────────────────────────────────────────────────────────────────

  const { data: stats } = useQuery<AiEnrichmentStats>({
    queryKey: ['ai-stats', projectId],
    queryFn:  () => aiEnrichmentService.getStats(projectId!).then(r => r.data),
    enabled:  !!projectId,
  });

  const { data: procStats } = useQuery({
    queryKey: ['processing-stats', projectId],
    queryFn:  () => processingService.getStats(projectId!).then(r => r.data),
    enabled:  !!projectId,
  });

  const { data: attemptsData } = useQuery({
    queryKey: ['enrichment-attempts', projectId],
    queryFn:  () => aiEnrichmentService.getAttempts(projectId!).then(r => r.data),
    enabled:  !!projectId && showAttempts,
  });

  const { data, isLoading } = useQuery({
    queryKey: ['enriched-items', projectId, page, impactFilter],
    queryFn:  () =>
      aiEnrichmentService.getByProject(
        projectId!, page, LIMIT, undefined, impactFilter || undefined,
      ).then(r => r.data),
    enabled: !!projectId,
  });

  // ── Mutation asynchrone → polling ──────────────────────────────────────────

  const retryMut = useMutation({
    mutationFn: () => aiEnrichmentService.retryFailed(projectId!),
    onSuccess: async (res) => {
      const d = res.data;
      await queryClient.invalidateQueries({ queryKey: ['enriched-items', projectId] });
      await queryClient.invalidateQueries({ queryKey: ['ai-stats', projectId] });
      setNotification({
        type: d.failed > 0 ? 'error' : 'success',
        msg: d.message
          ? d.message
          : `Relance des échecs : ${d.processed ?? 0} traité(s) · ${d.skipped ?? 0} ignoré(s) · ${d.failed ?? 0} erreur(s)`,
      });
      setTimeout(() => setNotification(null), 8000);
    },
    onError: (err: any) => {
      setNotification({
        type: 'error',
        msg: err?.response?.data?.message || 'Impossible de relancer les échecs temporaires.',
      });
      setTimeout(() => setNotification(null), 6000);
    },
  });

  const enrichMut = useMutation({
    mutationFn: () => aiEnrichmentService.enrichProject(projectId!),
    onMutate: () => {
      setPollTrigger(t => t + 1);
    },
    onSuccess: async (res) => {
      const d = res.data;
      await queryClient.invalidateQueries({ queryKey: ['enriched-items', projectId] });
      await queryClient.invalidateQueries({ queryKey: ['ai-stats', projectId] });
      if (!activeJobId) {
        setNotification({
          type: 'success',
          msg: `Enrichissement terminé : ${d.processed ?? 0} traités · ${d.skipped ?? 0} ignorés · ${d.failed ?? 0} erreurs`,
        });
        setTimeout(() => setNotification(null), 8000);
      }
    },
    onError: (err: any) => {
      setNotification({type:'error', msg:`Erreur : ${err?.response?.data?.message || err.message}`});
      setTimeout(() => setNotification(null), 5000);
    },
  });

  // Poll le dernier job RUNNING au montage + quand on clique "Lancer"
  const stopPolling = useCallback(() => {
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
    setActiveJobId(null);
    setJobProgress(null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let retries = 0;

    const startPolling = (jobId: string) => {
      setActiveJobId(jobId);
      pollRef.current = setInterval(async () => {
        if (cancelled) { if (pollRef.current) clearInterval(pollRef.current); return; }
        try {
          const r2 = await aiEnrichmentService.getJobById(jobId);
          const j = r2.data;
          if (!j) { if (pollRef.current) clearInterval(pollRef.current); stopPolling(); return; }
          setJobProgress({ processed: j.processed ?? 0, total: j.total ?? 0, skipped: j.skipped ?? 0, failed: j.failed ?? 0 });
          if (j.status === 'DONE' || j.status === 'FAILED' || j.status === 'CANCELLED') {
            if (pollRef.current) clearInterval(pollRef.current);
            stopPolling();
            await queryClient.invalidateQueries({ queryKey: ['enriched-items', projectId] });
            await queryClient.invalidateQueries({ queryKey: ['ai-stats', projectId] });
            setNotification({
              type: j.status === 'CANCELLED' ? 'success' : j.status === 'DONE' ? 'success' : 'error',
              msg: j.status === 'CANCELLED'
                ? 'Enrichissement annulé'
                : j.status === 'DONE'
                  ? `Enrichissement terminé : ${j.processed} traités · ${j.skipped} ignorés · ${j.failed} erreurs`
                  : "L'enrichissement a échoué",
            });
            setTimeout(() => setNotification(null), 8000);
          }
        } catch {
          if (pollRef.current) clearInterval(pollRef.current);
          stopPolling();
        }
      }, 3000);
    };

    const poll = async () => {
      try {
        const res = await aiEnrichmentService.getJobs(projectId!, 1);
        const lastJob = res.data?.[0];
        if (cancelled) return;
        if (!lastJob || lastJob.status !== 'RUNNING') {
          if (retries < 30) {
            retries++;
            setTimeout(poll, 1000);
          }
          return;
        }
        setJobProgress({ processed: lastJob.processed ?? 0, total: lastJob.total ?? 0, skipped: lastJob.skipped ?? 0, failed: lastJob.failed ?? 0 });
        startPolling(lastJob.id);
      } catch {
        if (retries < 30) {
          retries++;
          setTimeout(poll, 1000);
        }
      }
    };

    poll();
    return () => { cancelled = true; if (pollRef.current) clearInterval(pollRef.current); };
  }, [projectId, queryClient, stopPolling, pollTrigger]);

  // ── Données ────────────────────────────────────────────────────────────────

  const items: EnrichedItem[] = data?.data ?? [];
  const isRunning = enrichMut.isPending || !!activeJobId;

  const cardStyle: React.CSSProperties = {
    background: 'var(--va-surface)', border: '1px solid var(--va-border)', borderRadius: '1rem',
  };

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <Layout>
      <div className="p-4 sm:p-8 max-w-6xl mx-auto">

        {/* Notification */}
        {notification && (
          <div className="mb-4 px-4 py-3 rounded-xl text-sm font-medium"
            style={notification.type === 'success'
              ? {background:'rgba(16,185,129,0.1)', color:'var(--va-success)', border:'1px solid rgba(16,185,129,0.2)'}
              : {background:'rgba(239,68,68,0.1)', color:'var(--va-danger)', border:'1px solid rgba(239,68,68,0.2)'}}>
            {notification.msg}
          </div>
        )}

        {/* Breadcrumb */}
        <div className="mb-1">
          <Link to={`/projects/${projectId}`} className="text-xs font-medium"
            style={{ color: 'var(--va-text-muted)' }}>
            ← Retour au projet
          </Link>
        </div>

        {/* Header */}
        <div className="flex items-start justify-between mb-8">
          <div>
            <div className="flex items-center gap-3 mb-1">
              <h1 className="text-2xl font-bold text-white">Enrichissement IA</h1>
              <span className="text-xs px-2.5 py-1 rounded-full font-semibold"
                style={{ background: 'rgba(165,119,255,0.1)', color: 'var(--va-accent-text)',
                         border: '1px solid rgba(165,119,255,0.2)' }}>
                Sprint 5
              </span>
            </div>
            <p className="text-sm" style={{ color: 'var(--va-text-muted)' }}>
              Résumé automatique · Scoring de pertinence · Évaluation des hypothèses
            </p>
            <p className="text-xs mt-1 max-w-2xl" style={{ color: 'var(--va-text-muted)' }}>
              « Confiance LLM » est la confiance de génération du modèle, pas un
              score QCV ni une preuve de validité. Le soutien documentaire d'une
              hypothèse est indiqué par la QCV.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <Link to={`/projects/${projectId}/insights`}
              className="text-sm font-semibold px-4 py-2 rounded-xl transition"
              style={{ background: 'rgba(165,119,255,0.1)', color: 'var(--va-text-secondary)',
                       border: '1px solid rgba(165,119,255,0.2)' }}>
              📊 Dashboard insights
            </Link>
            <Link to={`/analyse/${projectId}`}
              className="text-sm font-semibold px-4 py-2 rounded-xl transition"
              style={{ background: 'rgba(34,211,238,0.1)', color: '#0E7490',
                       border: '1px solid rgba(34,211,238,0.2)' }}>
              Analyse Sprint 7
            </Link>
            <button
              type="button"
              onClick={() => setShowAttempts(v => !v)}
              className="text-sm font-semibold px-4 py-2 rounded-xl transition cursor-pointer"
              style={{
                background: showAttempts ? 'rgba(165,119,255,0.18)' : 'var(--va-surface)',
                color: showAttempts ? 'var(--va-text-secondary)' : 'var(--va-text)',
                border: '1px solid var(--va-border-strong)',
              }}>
              {showAttempts ? 'Masquer tentatives' : 'Tentatives IA'}
            </button>
            <button
              onClick={() => retryMut.mutate()}
              disabled={isRunning || retryMut.isPending}
              className="text-sm font-semibold px-4 py-2 rounded-xl transition"
              title="Relance uniquement les échecs temporaires, dans la limite des décisions de qualification"
              style={{
                background: isRunning || retryMut.isPending ? 'var(--va-border)' : 'rgba(251,191,36,0.1)',
                color:  isRunning || retryMut.isPending ? 'var(--va-text-muted)' : 'var(--va-warning)',
                border: '1px solid rgba(251,191,36,0.25)',
                cursor: isRunning || retryMut.isPending ? 'not-allowed' : 'pointer',
              }}>
              {retryMut.isPending ? 'Relance...' : '↻ Relancer les échecs'}
            </button>
            <button
              onClick={() => enrichMut.mutate()}
              disabled={isRunning || retryMut.isPending}
              className="text-sm font-semibold px-4 py-2 rounded-xl transition"
              style={{
                background: isRunning || retryMut.isPending ? 'var(--va-border)' : '#A577FF',
                color:  isRunning || retryMut.isPending ? 'var(--va-text-muted)' : 'white',
                cursor: isRunning || retryMut.isPending ? 'not-allowed' : 'pointer',
              }}>
              {isRunning ? 'En cours...' : 'Lancer l\'enrichissement IA'}
            </button>

          </div>
        </div>

        {/* Synthèse des tentatives d'enrichissement */}
        {showAttempts && (
          <div className="mb-6 rounded-xl p-5 border" style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)' }}>
            <div className="flex items-center justify-between mb-3">
              <p className="text-xs font-bold uppercase tracking-widest" style={{ color: 'var(--va-text-secondary)' }}>
                Synthèse des tentatives d'enrichissement
              </p>
              <button
                type="button"
                onClick={() => setShowAttempts(false)}
                className="text-xs hover:text-white cursor-pointer"
                style={{ color: 'var(--va-text-muted)' }}>
                Fermer
              </button>
            </div>
            {!attemptsData ? (
              <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Chargement…</p>
            ) : Array.isArray(attemptsData) && attemptsData.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Aucune tentative enregistrée pour ce projet.</p>
            ) : Array.isArray(attemptsData) ? (
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {attemptsData.slice(0, 20).map((att: any) => (
                  <div key={att.id ?? `${att.processed_item_id}-${att.attempt_number}`}
                    className="flex flex-wrap items-center justify-between gap-2 text-xs px-3 py-2 rounded-lg"
                    style={{ background: 'var(--va-canvas)', border: '1px solid var(--va-border)' }}>
                    <span className="font-medium text-[var(--va-text)] truncate max-w-md">
                      {att.processed_item?.title ?? att.processed_item_id ?? 'Document'}
                    </span>
                    <div className="flex items-center gap-3 shrink-0" style={{ color: 'var(--va-text-secondary)' }}>
                      <span>Statut : <strong className="text-white">{att.status}</strong></span>
                      {att.error_type && <span style={{ color: 'var(--va-warning)' }}>{att.error_type}</span>}
                      {att.model_used && <span>{att.model_used}</span>}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <pre className="text-[11px] overflow-x-auto p-3 rounded-lg" style={{ background: 'var(--va-canvas)', color: 'var(--va-text)' }}>
                {JSON.stringify(attemptsData, null, 2)}
              </pre>
            )}
          </div>
        )}

        {/* Progress bar */}
        {isRunning && jobProgress && jobProgress.total > 0 && (
          <div className="mb-6 rounded-2xl p-5" style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}>
            <div className="flex items-center justify-between mb-2">
              <p className="text-xs font-semibold" style={{ color: 'var(--va-accent-text)' }}>
                Enrichissement IA en cours...
              </p>
              <span className="text-xs font-bold" style={{ color: 'var(--va-text-secondary)' }}>
                {Math.round((jobProgress.processed / jobProgress.total) * 100)}%
              </span>
            </div>
            <div className="h-3 rounded-full overflow-hidden" style={{ background: 'var(--va-border)' }}>
              <div className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${Math.round((jobProgress.processed / jobProgress.total) * 100)}%`,
                  background: 'linear-gradient(90deg,#A577FF,#C8AAFF)',
                }} />
            </div>
            <div className="flex items-center justify-between mt-2">
              <div className="flex gap-4 text-[10px]" style={{ color: 'var(--va-text-muted)' }}>
                <span>{jobProgress.processed} traités</span>
                <span>{jobProgress.skipped} ignorés</span>
                <span>{jobProgress.failed} erreurs</span>
                <span>{jobProgress.total} total</span>
              </div>
              <button
                onClick={async () => {
                  if (!activeJobId) return;
                  try {
                    await aiEnrichmentService.cancelJob(activeJobId);
                    stopPolling();
                    setNotification({ type: 'success', msg: 'Enrichissement arrêté' });
                    setTimeout(() => setNotification(null), 5000);
                  } catch { /* */ }
                }}
                className="text-xs px-3 py-1.5 rounded-lg transition"
                style={{ background: '#450a0a', color: 'var(--va-danger)', border: '1px solid #7f1d1d' }}>
                ✕ Stop
              </button>
            </div>
          </div>
        )}

        {/* Stats Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
          {[
            { label: 'Items enrichis', value: stats?.total_enriched ?? 0,
              sub: `sur ${procStats?.total_processed ?? 0} nettoyés`, color: 'var(--va-accent-text)' },
            { label: 'Score moyen',
              value: `${Math.round((stats?.avg_relevance ?? 0) * 100)}%`,
              sub: 'pertinence', color: 'var(--va-success)' },
            { label: 'Confiance LLM moy.',
              value: `${Math.round((stats?.avg_confidence ?? 0) * 100)}%`,
              sub: 'génération LLM (≠ QCV)', color: 'var(--va-text-secondary)' },
            { label: 'Modèle IA', value: stats?.model_used ?? 'Mistral',
              sub: 'LLM local', color: 'var(--va-warning)' },
          ].map((s, i) => (
            <div key={i} style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)',
                                   borderRadius: '1rem', padding: '1.25rem' }}>
              <p className="text-xs mb-1" style={{ color: 'var(--va-text-muted)' }}>{s.label}</p>
              <p className="text-2xl font-bold mb-0.5" style={{ color: s.color }}>{s.value}</p>
              <p className="text-[10px]" style={{ color: 'var(--va-text-muted)' }}>{s.sub}</p>
            </div>
          ))}
        </div>

        {/* Filtres impact */}
        {stats?.by_impact && (
          <div style={{ ...cardStyle, padding: '1.25rem', marginBottom: '1.5rem' }}>
            <p className="text-xs font-bold uppercase tracking-widest mb-3"
              style={{ color: 'var(--va-text-muted)' }}>
              Filtrer par impact — cliquez pour filtrer
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => { setImpact(''); setPage(1); }}
                className="text-xs px-3 py-1.5 rounded-xl transition"
                style={impactFilter === ''
                  ? { background: 'var(--gradient-soft)', color: 'white' }
                  : { background: 'var(--va-surface-sunken)', color: 'var(--va-text-muted)', border: '1px solid var(--va-border)' }}>
                Tous ({stats.total_enriched ?? 0})
              </button>
              {(Object.entries(IMPACT_CFG) as [HypothesisImpact, typeof IMPACT_CFG[HypothesisImpact]][])
                .map(([key, cfg]) => {
                  const count    = (stats.by_impact as Record<string, number>)?.[key] ?? 0;
                  const isActive = impactFilter === key;
                  return (
                    <button key={key}
                      onClick={() => { setImpact(isActive ? '' : key); setPage(1); }}
                      className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-xl transition"
                      style={{
                        background: isActive ? cfg.bg : 'var(--va-surface-sunken)',
                        border:     `1px solid ${isActive ? cfg.border : 'var(--va-border)'}`,
                        color:      isActive ? cfg.color : 'var(--va-text-muted)',
                      }}>
                      <span>{cfg.icon}</span>
                      <span>{cfg.label}</span>
                      <span className="font-bold" style={{ color: cfg.color }}>({count})</span>
                    </button>
                  );
                })}
            </div>
          </div>
        )}

        {/* Liste items */}
        <div style={{ ...cardStyle, overflow: 'hidden' }}>

          {/* Header tableau */}
          <div className="grid px-5 py-3 text-[10px] font-bold uppercase tracking-widest"
            style={{
              gridTemplateColumns: '1fr 165px 110px 110px 50px',
              color: 'var(--va-text-muted)', borderBottom: '1px solid var(--va-border)', background: 'var(--va-surface-sunken)',
            }}>
            <span>Titre / Résumé</span>
            <span>Impact hypothèse</span>
            <span>Pertinence</span>
            <span>Confiance LLM</span>
            <span>Sent.</span>
          </div>

          {isLoading ? (
            <div className="py-16 text-center text-sm" style={{ color: 'var(--va-text-muted)' }}>
              Chargement...
            </div>
          ) : items.length === 0 ? (
            <div className="py-16 text-center">
              <p className="text-4xl mb-3">🧠</p>
              <p className="text-sm font-medium text-white mb-1">
                {impactFilter ? 'Aucun résultat pour ce filtre' : 'Aucun insight IA disponible'}
              </p>
              <p className="text-xs mb-5" style={{ color: 'var(--va-text-muted)' }}>
                {!impactFilter && 'Lancez l\'enrichissement pour analyser vos données nettoyées'}
              </p>
              {!impactFilter && (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => enrichMut.mutate()}
                    disabled={isRunning}
                    className="text-sm font-semibold px-5 py-2 rounded-xl text-white"
                    style={{ background: 'var(--gradient-soft)' }}>
                    Lancer l'enrichissement IA
                  </button>

                </div>
              )}
            </div>
          ) : (
            <>
              {items.map((item) => {
                const sentKey = item.sentiment?.toUpperCase() ?? '';
                const sent    = SENTIMENT_COLORS[sentKey];
                const title   = item.processed_item?.title ?? 'Sans titre';
                const summary = item.summary ?? item.answer ?? 'Aucun résumé';
                return (
                  <div key={item.id}
                    onClick={() => setSelected(item)}
                    className="grid px-5 py-4 items-center cursor-pointer hover:bg-violet-500/10 transition"
                    style={{
                      gridTemplateColumns: '1fr 165px 110px 110px 50px',
                      borderBottom: '1px solid var(--va-border)',
                    }}>
                    <div className="min-w-0 pr-4">
                      <p className="text-sm font-semibold text-white line-clamp-1 mb-1">{title}</p>
                      <p className="text-xs line-clamp-2" style={{ color: 'var(--va-text-muted)' }}>{summary}</p>
                    </div>
                    <div><ImpactBadge impact={item.hypothesis_impact} /></div>
                    <div><ScoreBar value={item.relevance_score ?? 0} color="#047857" /></div>
                    <div><ScoreBar value={item.confidence_score ?? 0} color="#4B2E9E" /></div>
                    <div className="text-lg text-center">
                      {sent?.emoji ?? '—'}
                    </div>
                  </div>
                );
              })}

              {/* Pagination */}
              {data?.totalPages > 1 && (
                <div className="px-5 py-4 flex items-center justify-between"
                  style={{ borderTop: '1px solid var(--va-border)' }}>
                  <button onClick={() => setPage(p => Math.max(1, p - 1))}
                    disabled={page === 1}
                    className="text-xs px-3 py-1.5 rounded-lg"
                    style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)',
                             color: page === 1 ? 'var(--va-text-muted)' : 'var(--va-text-secondary)' }}>
                    Précédent
                  </button>
                  <span className="text-xs" style={{ color: 'var(--va-text-muted)' }}>
                    Page {data.page} / {data.totalPages} · {data.total} insights
                  </span>
                  <button onClick={() => setPage(p => Math.min(data.totalPages, p + 1))}
                    disabled={page === data.totalPages}
                    className="text-xs px-3 py-1.5 rounded-lg"
                    style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)',
                             color: page === data.totalPages ? 'var(--va-text-muted)' : 'var(--va-text-secondary)' }}>
                    Suivant
                  </button>
                </div>
              )}
            </>
          )}
        </div>

      </div>

      {selectedItem && (
        <EnrichedItemModal item={selectedItem} onClose={() => setSelected(null)} />
      )}
    </Layout>
  );
}
