/**
 * Onglet « Synthèse stratégique » : consultation des insights stratégiques
 * persistés (OPPORTUNITY, THREAT, RISK, ADVANTAGE) avec leurs preuves et
 * évaluations d'hypothèses QCV.
 *
 * Les indicateurs restent séparés : aucune fusion CRAAP / QCV / Qualification,
 * aucun score global.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { insightService } from '../services/api';

export const STRATEGIC_CATEGORY_LABEL: Record<string, string> = {
  OPPORTUNITY: 'Opportunité',
  THREAT: 'Menace',
  RISK: 'Risque',
  ADVANTAGE: 'Avantage',
};

export const STRATEGIC_CATEGORY_STYLE: Record<string, { color: string; bg: string }> = {
  OPPORTUNITY: { color: '#34d399', bg: 'rgba(16,185,129,0.12)' },
  THREAT: { color: '#f87171', bg: 'rgba(239,68,68,0.12)' },
  RISK: { color: '#fbbf24', bg: 'rgba(251,191,36,0.12)' },
  ADVANTAGE: { color: '#60a5fa', bg: 'rgba(59,130,246,0.12)' },
};

const STATUS_LABEL: Record<string, string> = {
  PROPOSED: 'Proposé',
  VALIDATED: 'Validé',
  REJECTED: 'Rejeté',
};

const QCV_STATUS_LABEL: Record<string, string> = {
  OPEN: 'Ouverte',
  PARTIALLY_SUPPORTED: 'Partiellement supportée',
  SUPPORTED: 'Supportée',
  CONTRADICTED: 'Contredite',
  NEEDS_MORE_RESEARCH: 'À approfondir',
};

const CATEGORIES = ['OPPORTUNITY', 'THREAT', 'RISK', 'ADVANTAGE'] as const;

const STATUSES = ['PROPOSED', 'VALIDATED', 'REJECTED'] as const;
const PAGE_SIZE = 20;

function formatDate(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('fr-FR', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function CategoryBadge({ category }: { category: string }) {
  const style = STRATEGIC_CATEGORY_STYLE[category] ?? { color: '#9ca3af', bg: 'rgba(156,163,175,0.12)' };
  return (
    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full"
      style={{ color: style.color, background: style.bg }}>
      {STRATEGIC_CATEGORY_LABEL[category] ?? category}
    </span>
  );
}

export function StrategicInsightDetailCard({
  detail,
  onStatusChange,
  isUpdating,
  reviewError,
}: {
  detail: any;
  onStatusChange?: (status: 'PROPOSED' | 'VALIDATED' | 'REJECTED', note?: string) => void;
  isUpdating?: boolean;
  reviewError?: string | null;
}) {
  const [note, setNote] = useState('');
  if (!detail?.insight) return null;
  const { insight, evidence, hypothesis_evaluations } = detail;
  const reviewHistory: any[] = Array.isArray(insight.metadata?.review_history)
    ? insight.metadata.review_history
    : [];
  const lastReview = insight.metadata?.last_review;

  return (
    <div className="space-y-4" data-testid="strategic-detail">
      <div className="rounded-2xl p-4" style={{ background: '#161b27', border: '1px solid #1e2535' }}>
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <CategoryBadge category={insight.category} />
          {insight.status && (
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
              style={{
                background: insight.status === 'VALIDATED'
                  ? 'rgba(16,185,129,0.14)'
                  : insight.status === 'REJECTED'
                    ? 'rgba(239,68,68,0.14)'
                    : '#1e2535',
                color: insight.status === 'VALIDATED'
                  ? '#34d399'
                  : insight.status === 'REJECTED'
                    ? '#f87171'
                    : '#9ca3af',
              }}>
              {STATUS_LABEL[insight.status] ?? insight.status}
            </span>
          )}
          <span className="text-[10px]" style={{ color: '#4b5568' }}>
            Persisté le {formatDate(insight.created_at)}
          </span>
        </div>
        <h3 className="text-base font-bold text-white leading-snug">{insight.title}</h3>
        <p className="text-sm mt-2 leading-relaxed" style={{ color: '#d1d5db' }}>
          {insight.description}
        </p>
        <p className="text-[10px] mt-3" style={{ color: '#4b5568' }}>
          Indicateur qualitatif distinct de la Qualification, du QCV et de CRAAP. Aucun score global.
        </p>

        {onStatusChange && (
          <div className="mt-4 pt-3 border-t space-y-2" style={{ borderColor: '#1e2535' }}>
            <p className="text-[10px] font-bold uppercase tracking-widest" style={{ color: '#6b7280' }}>
              Validation humaine
            </p>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              placeholder="Justification (obligatoire pour rejeter, recommandée pour valider)…"
              className="w-full rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
              style={{ background: '#0f1117', border: '1px solid #1e2535' }}
              data-testid="strategic-review-note"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={isUpdating || insight.status === 'VALIDATED'}
                onClick={() => { onStatusChange('VALIDATED', note.trim() || undefined); setNote(''); }}
                className="text-xs font-semibold px-3 py-1.5 rounded-xl transition disabled:opacity-40"
                style={{ background: 'rgba(16,185,129,0.16)', color: '#34d399', border: '1px solid rgba(16,185,129,0.35)' }}
                data-testid="strategic-validate-btn">
                Valider
              </button>
              <button
                type="button"
                disabled={isUpdating || insight.status === 'REJECTED'}
                onClick={() => { onStatusChange('REJECTED', note.trim() || undefined); }}
                className="text-xs font-semibold px-3 py-1.5 rounded-xl transition disabled:opacity-40"
                style={{ background: 'rgba(239,68,68,0.16)', color: '#f87171', border: '1px solid rgba(239,68,68,0.35)' }}
                data-testid="strategic-reject-btn">
                Rejeter
              </button>
              {insight.status !== 'PROPOSED' && (
                <button
                  type="button"
                  disabled={isUpdating}
                  onClick={() => { onStatusChange('PROPOSED', note.trim() || undefined); setNote(''); }}
                  className="text-xs font-semibold px-3 py-1.5 rounded-xl transition disabled:opacity-40"
                  style={{ background: '#1e2535', color: '#d1d5db' }}
                  data-testid="strategic-reopen-btn">
                  Remettre en proposition
                </button>
              )}
            </div>
            {reviewError && (
              <p className="text-xs" style={{ color: '#f87171' }} data-testid="strategic-review-error">
                {reviewError}
              </p>
            )}
            {lastReview && (
              <p className="text-[10px]" style={{ color: '#6b7280' }}>
                Dernière décision : {STATUS_LABEL[lastReview.to] ?? lastReview.to} le {formatDate(lastReview.at)}
                {lastReview.note ? ` — « ${lastReview.note} »` : ''}
                {reviewHistory.length > 1 ? ` (${reviewHistory.length} transitions enregistrées)` : ''}
              </p>
            )}
          </div>
        )}
      </div>

      <div className="rounded-2xl p-4" style={{ background: '#161b27', border: '1px solid #1e2535' }}
        data-testid="strategic-evidence-section">
        <p className="text-xs font-bold uppercase tracking-widest mb-3" style={{ color: '#6b7280' }}>
          Preuves justificatives ({evidence?.length ?? 0})
        </p>
        {!evidence || evidence.length === 0 ? (
          <p className="text-xs" style={{ color: '#6b7280' }} data-testid="strategic-no-evidence">
            Aucune preuve liée — aucune conclusion ne devrait exister sans justificatif.
          </p>
        ) : (
          <ul className="space-y-3">
            {evidence.map((item: any) => (
              <li key={item.id} className="rounded-xl p-3" style={{ background: '#0f1117', border: '1px solid #1e2535' }}>
                <p className="text-xs font-semibold text-white">{item.claim}</p>
                <p className="text-xs mt-1 italic" style={{ color: '#d1d5db' }}>« {item.quote} »</p>
                <div className="flex flex-wrap gap-3 mt-2 text-[10px]" style={{ color: '#6b7280' }}>
                  {item.document?.title && <span>Document : {item.document.title}</span>}
                  {item.document?.source_name && <span>Source : {item.document.source_name}</span>}
                  {item.polarity && <span>Polarité : {item.polarity}</span>}
                  {(item.document?.article_url || item.document?.source_url || item.source_url) && (
                    <a href={item.document?.article_url || item.document?.source_url || item.source_url}
                      target="_blank" rel="noopener noreferrer" className="hover:underline"
                      style={{ color: '#60a5fa' }}>
                      Ouvrir la source
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-2xl p-4" style={{ background: '#161b27', border: '1px solid #1e2535' }}
        data-testid="strategic-hypotheses-section">
        <p className="text-xs font-bold uppercase tracking-widest mb-3" style={{ color: '#6b7280' }}>
          Hypothèses évaluées liées ({hypothesis_evaluations?.length ?? 0})
        </p>
        {!hypothesis_evaluations || hypothesis_evaluations.length === 0 ? (
          <p className="text-xs" style={{ color: '#6b7280' }}>Aucune évaluation d’hypothèse liée.</p>
        ) : (
          <ul className="space-y-2">
            {hypothesis_evaluations.map((evaluation: any) => (
              <li key={evaluation.id} className="rounded-xl p-3 flex flex-wrap items-center gap-3"
                style={{ background: '#0f1117', border: '1px solid #1e2535' }}>
                <span className="text-xs font-semibold text-white">
                  {QCV_STATUS_LABEL[evaluation.status] ?? evaluation.status}
                </span>
                <span className="text-[10px]" style={{ color: '#9ca3af' }}>
                  QCV {evaluation.weighted_score != null ? Number(evaluation.weighted_score).toFixed(2) : '—'}
                  {' · '}{evaluation.exploitable_evidence_count ?? 0} preuve(s) exploitable(s)
                  {' · '}{evaluation.independent_evidence_count ?? 0} source(s) indép.
                </span>
                {evaluation.status_reason && (
                  <span className="text-[10px]" style={{ color: '#4b5568' }}>
                    Motif : {evaluation.status_reason}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default function StrategicInsightsPanel({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);

  const { data: list, isLoading, isError, refetch } = useQuery({
    queryKey: ['strategic-insights', projectId, category, status, page],
    queryFn: () =>
      insightService
        .getStrategicInsights(projectId, {
          ...(category ? { category } : {}),
          ...(status ? { status } : {}),
          page,
          limit: PAGE_SIZE,
        })
        .then((r) => r.data),
    enabled: !!projectId,
  });

  const { data: detail, isLoading: detailLoading, isError: detailError } = useQuery({
    queryKey: ['strategic-insight-detail', projectId, selectedId],
    queryFn: () => insightService.getStrategicInsight(projectId, selectedId!).then((r) => r.data),
    enabled: !!projectId && !!selectedId,
  });

  const generateMutation = useMutation({
    mutationFn: () => insightService.generateStrategic(projectId),
    onSuccess: (res) => {
      const r = res.data ?? {};
      setNotice(
        `Génération terminée : ${r.created ?? 0} créé(s), ${r.skipped_existing ?? 0} déjà présent(s), ` +
        `${r.rejected_no_evidence ?? 0} rejeté(s) sans preuve, ${r.rejected_invalid_relation ?? 0} rejeté(s) relation invalide.`,
      );
      setPage(1);
      queryClient.invalidateQueries({ queryKey: ['strategic-insights', projectId] });
    },
    onError: () => setNotice('Échec de la génération des insights stratégiques.'),
  });

  const statusMutation = useMutation({
    mutationFn: (vars: { id: string; status: 'PROPOSED' | 'VALIDATED' | 'REJECTED'; note?: string }) =>
      insightService.updateStrategicStatus(projectId, vars.id, { status: vars.status, note: vars.note }),
    onSuccess: (_res, vars) => {
      setReviewError(null);
      setNotice(`Statut mis à jour : ${STATUS_LABEL[vars.status] ?? vars.status}.`);
      queryClient.invalidateQueries({ queryKey: ['strategic-insights', projectId] });
      queryClient.invalidateQueries({ queryKey: ['strategic-insight-detail', projectId, vars.id] });
    },
    onError: (err: any) => {
      const msg = err?.response?.data?.message;
      setReviewError(Array.isArray(msg) ? msg.join(', ') : (msg || 'Impossible de mettre à jour le statut.'));
    },
  });

  const rows = list?.data ?? [];
  const totalPages = list?.totalPages ?? 0;

  return (
    <div className="space-y-4" data-testid="strategic-panel">
      <div className="flex flex-wrap items-center gap-2">
        {['', ...CATEGORIES].map((value) => (
          <button key={value || 'ALL'}
            onClick={() => { setCategory(value); setPage(1); setSelectedId(null); }}
            className="text-xs px-3 py-1.5 rounded-xl font-semibold"
            style={category === value
              ? { background: 'linear-gradient(135deg,#3b82f6,#6366f1)', color: 'white' }
              : { background: '#161b27', color: '#6b7280', border: '1px solid #1e2535' }}>
            {value ? STRATEGIC_CATEGORY_LABEL[value] : 'Toutes'}
          </button>
        ))}
        <button
          onClick={() => generateMutation.mutate()}
          disabled={generateMutation.isPending}
          className="text-xs px-3 py-1.5 rounded-xl font-semibold ml-auto"
          style={{ background: 'linear-gradient(135deg,#3b82f6,#6366f1)', color: 'white', opacity: generateMutation.isPending ? 0.6 : 1 }}
          data-testid="strategic-generate-button">
          {generateMutation.isPending ? 'Génération...' : 'Générer les insights stratégiques'}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2" data-testid="strategic-status-filters">
        <span className="text-[10px] uppercase tracking-widest" style={{ color: '#4b5568' }}>Statut</span>
        {['', ...STATUSES].map((value) => (
          <button key={value || 'ANY'}
            onClick={() => { setStatus(value); setPage(1); setSelectedId(null); }}
            className="text-xs px-3 py-1 rounded-xl font-semibold"
            style={status === value
              ? { background: '#1e2535', color: '#e5e7eb', border: '1px solid #6366f1' }
              : { background: 'transparent', color: '#6b7280', border: '1px solid #1e2535' }}>
            {value ? STATUS_LABEL[value] : 'Tous statuts'}
          </button>
        ))}
      </div>

      {notice && (
        <p className="text-xs px-3 py-2 rounded-xl" style={{ background: '#161b27', color: '#9ca3af', border: '1px solid #1e2535' }}>
          {notice}
        </p>
      )}

      {isLoading ? (
        <p className="text-xs py-8 text-center" style={{ color: '#6b7280' }} data-testid="strategic-loading">
          Chargement des insights stratégiques…
        </p>
      ) : isError ? (
        <div className="text-center py-8" data-testid="strategic-error">
          <p className="text-xs mb-2" style={{ color: '#f87171' }}>Impossible de charger les insights stratégiques.</p>
          <button onClick={() => refetch()} className="text-xs px-3 py-1 rounded-lg"
            style={{ background: '#161b27', color: '#60a5fa', border: '1px solid #1e2535' }}>Réessayer</button>
        </div>
      ) : rows.length === 0 ? (
        <p className="text-xs py-8 text-center" style={{ color: '#6b7280' }} data-testid="strategic-empty">
          Aucun insight stratégique persisté{category ? ' pour cette catégorie' : ''}.
        </p>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-2">
            {rows.map((row: any) => (
              <button key={row.id} onClick={() => { setSelectedId(row.id); setReviewError(null); }}
                className="w-full text-left rounded-2xl p-4"
                style={{
                  background: '#161b27',
                  border: selectedId === row.id ? '1px solid #6366f1' : '1px solid #1e2535',
                }}
                data-testid="strategic-insight-row">
                <div className="flex items-center gap-2 mb-1">
                  <CategoryBadge category={row.category} />
                  {row.status && (
                    <span className="text-[10px]" style={{ color: '#6b7280' }}>
                      {STATUS_LABEL[row.status] ?? row.status}
                    </span>
                  )}
                </div>
                <p className="text-sm font-semibold text-white leading-snug">{row.title}</p>
                <p className="text-xs mt-1 line-clamp-2" style={{ color: '#9ca3af' }}>{row.description}</p>
                <p className="text-[10px] mt-2" style={{ color: '#4b5568' }}>
                  {row.evidence_links_count ?? 0} preuve(s) · {row.hypothesis_links_count ?? 0} hypothèse(s) évaluée(s) · {formatDate(row.created_at)}
                </p>
              </button>
            ))}
            {totalPages > 1 && (
              <div className="flex items-center justify-between pt-1" data-testid="strategic-pagination">
                <button disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="text-xs px-3 py-1 rounded-lg"
                  style={{ background: '#161b27', color: page <= 1 ? '#374151' : '#60a5fa', border: '1px solid #1e2535' }}>
                  Précédent
                </button>
                <span className="text-[10px]" style={{ color: '#6b7280' }}>
                  Page {list?.page ?? page} / {totalPages}
                </span>
                <button disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="text-xs px-3 py-1 rounded-lg"
                  style={{ background: '#161b27', color: page >= totalPages ? '#374151' : '#60a5fa', border: '1px solid #1e2535' }}>
                  Suivant
                </button>
              </div>
            )}
          </div>
          <div>
            {!selectedId ? (
              <p className="text-xs rounded-2xl p-6 text-center" style={{ background: '#161b27', color: '#6b7280', border: '1px solid #1e2535' }}>
                Sélectionnez un insight pour consulter ses preuves et ses hypothèses évaluées.
              </p>
            ) : detailLoading ? (
              <p className="text-xs py-6 text-center" style={{ color: '#6b7280' }}>Chargement du détail…</p>
            ) : detailError ? (
              <p className="text-xs py-6 text-center" style={{ color: '#f87171' }}>Impossible de charger le détail de l’insight.</p>
            ) : (
              <StrategicInsightDetailCard
                detail={detail}
                isUpdating={statusMutation.isPending}
                reviewError={reviewError}
                onStatusChange={(nextStatus, reviewNote) => {
                  if (!selectedId) return;
                  statusMutation.mutate({ id: selectedId, status: nextStatus, note: reviewNote });
                }}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
