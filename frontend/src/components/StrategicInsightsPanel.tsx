/**
 * Onglet « Synthèse stratégique » : consultation et arbitrage humain des
 * insights stratégiques persistés (OPPORTUNITY, THREAT, RISK, ADVANTAGE) avec
 * leurs preuves vérifiées et évaluations d'hypothèses QCV.
 *
 * Les indicateurs restent séparés : aucune fusion CRAAP / QCV / Qualification,
 * aucun score global.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatApiError, insightService } from '../services/api';

export const STRATEGIC_CATEGORY_LABEL: Record<string, string> = {
  OPPORTUNITY: 'Opportunité',
  THREAT: 'Menace',
  RISK: 'Risque',
  ADVANTAGE: 'Avantage',
};

const STRATEGIC_CATEGORY_PLURAL: Record<string, string> = {
  OPPORTUNITY: 'Opportunités',
  THREAT: 'Menaces',
  RISK: 'Risques',
  ADVANTAGE: 'Avantages',
};

const STRATEGIC_CATEGORY_DESC: Record<string, string> = {
  OPPORTUNITY: 'Leviers de croissance et ouvertures marché détectés',
  THREAT: 'Facteurs externes pouvant pénaliser le projet',
  RISK: 'Incertitudes et points de vulnérabilité identifiés',
  ADVANTAGE: 'Atouts compétitifs et positions favorables',
};

export const STRATEGIC_CATEGORY_STYLE: Record<string, { color: string; bg: string; border: string }> = {
  OPPORTUNITY: { color: 'var(--va-success)', bg: 'rgba(16,185,129,0.1)', border: 'rgba(16,185,129,0.28)' },
  THREAT: { color: 'var(--va-danger)', bg: 'rgba(239,68,68,0.1)', border: 'rgba(239,68,68,0.28)' },
  RISK: { color: 'var(--va-warning)', bg: 'rgba(245,158,11,0.1)', border: 'rgba(245,158,11,0.28)' },
  ADVANTAGE: { color: 'var(--va-text-secondary)', bg: 'rgba(165,119,255,0.1)', border: 'rgba(165,119,255,0.28)' },
};

const STATUS_LABEL: Record<string, string> = {
  PROPOSED: 'Proposé',
  VALIDATED: 'Validé',
  REJECTED: 'Rejeté',
};

const STATUS_STYLE: Record<string, { color: string; bg: string }> = {
  PROPOSED: { color: 'var(--va-text-secondary)', bg: 'rgba(148,163,184,0.12)' },
  VALIDATED: { color: 'var(--va-success)', bg: 'rgba(16,185,129,0.14)' },
  REJECTED: { color: 'var(--va-danger)', bg: 'rgba(239,68,68,0.14)' },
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
  const style = STRATEGIC_CATEGORY_STYLE[category] ?? { color: 'var(--va-text-secondary)', bg: 'rgba(156,163,175,0.12)', border: 'var(--va-border-strong)' };
  return (
    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
      style={{ color: style.color, background: style.bg, border: `1px solid ${style.border}` }}>
      {STRATEGIC_CATEGORY_LABEL[category] ?? category}
    </span>
  );
}

export function StrategicInsightDetailCard({
  detail,
  onStatusChange,
  updatingStatus,
}: {
  detail: any;
  onStatusChange?: (status: 'PROPOSED' | 'VALIDATED' | 'REJECTED') => void;
  updatingStatus?: boolean;
}) {
  if (!detail?.insight) return null;
  const { insight, evidence, hypothesis_evaluations } = detail;
  const statusStyle = STATUS_STYLE[insight.status] ?? STATUS_STYLE.PROPOSED;
  return (
    <div className="space-y-4" data-testid="strategic-detail">
      <div className="rounded-xl p-5" style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}>
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <CategoryBadge category={insight.category} />
          {insight.status && (
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
              style={{ background: statusStyle.bg, color: statusStyle.color }}>
              {STATUS_LABEL[insight.status] ?? insight.status}
            </span>
          )}
          <span className="text-[11px] ml-auto" style={{ color: 'var(--va-text-muted)' }}>
            Persisté le {formatDate(insight.created_at)}
          </span>
        </div>
        <h3 className="text-base font-semibold text-white leading-snug">{insight.title}</h3>
        <p className="text-sm mt-2 leading-relaxed" style={{ color: 'var(--va-text)' }}>
          {insight.description}
        </p>

        {onStatusChange && (
          <div className="flex flex-wrap items-center gap-2 mt-4 pt-4 border-t" style={{ borderColor: 'var(--va-border)' }}>
            <span className="text-[10px] uppercase tracking-wider font-semibold mr-1" style={{ color: 'var(--va-text-muted)' }}>
              Arbitrage analyste
            </span>
            <button
              type="button"
              disabled={updatingStatus || insight.status === 'VALIDATED'}
              onClick={() => onStatusChange('VALIDATED')}
              data-testid="strategic-validate-button"
              className="text-xs font-semibold px-3 py-1.5 rounded-lg border disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
              style={{ background: 'rgba(16,185,129,0.12)', color: 'var(--va-success)', borderColor: 'rgba(16,185,129,0.3)' }}>
              Valider
            </button>
            <button
              type="button"
              disabled={updatingStatus || insight.status === 'REJECTED'}
              onClick={() => onStatusChange('REJECTED')}
              data-testid="strategic-reject-button"
              className="text-xs font-semibold px-3 py-1.5 rounded-lg border disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
              style={{ background: 'rgba(239,68,68,0.1)', color: 'var(--va-danger)', borderColor: 'rgba(239,68,68,0.28)' }}>
              Rejeter
            </button>
            {insight.status !== 'PROPOSED' && (
              <button
                type="button"
                disabled={updatingStatus}
                onClick={() => onStatusChange('PROPOSED')}
                className="text-xs font-medium px-3 py-1.5 rounded-lg border disabled:opacity-40 cursor-pointer"
                style={{ background: 'transparent', color: 'var(--va-text-secondary)', borderColor: 'var(--va-border)' }}>
                Repasser en proposé
              </button>
            )}
          </div>
        )}

        <p className="text-[11px] mt-3" style={{ color: 'var(--va-text-muted)' }}>
          Indicateur qualitatif distinct de la Qualification, du QCV et de CRAAP. Aucun score global.
        </p>
      </div>

      <div className="rounded-xl p-5" style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}
        data-testid="strategic-evidence-section">
        <p className="text-[11px] font-semibold uppercase tracking-widest mb-3" style={{ color: 'var(--va-text-muted)' }}>
          Preuves justificatives ({evidence?.length ?? 0})
        </p>
        {!evidence || evidence.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--va-text-muted)' }} data-testid="strategic-no-evidence">
            Aucune preuve liée — aucune conclusion ne devrait exister sans justificatif.
          </p>
        ) : (
          <ul className="space-y-3">
            {evidence.map((item: any) => (
              <li key={item.id} className="rounded-lg p-3" style={{ background: 'var(--va-canvas)', border: '1px solid var(--va-border)' }}>
                <p className="text-xs font-semibold text-[var(--va-text)]">{item.claim}</p>
                <p className="text-xs mt-1.5 italic leading-relaxed" style={{ color: 'var(--va-text)' }}>« {item.quote} »</p>
                <div className="flex flex-wrap gap-3 mt-2 text-[11px]" style={{ color: 'var(--va-text-muted)' }}>
                  {item.document?.title && <span>Document : {item.document.title}</span>}
                  {item.document?.source_name && <span>Source : {item.document.source_name}</span>}
                  {item.polarity && <span>Polarité : {item.polarity}</span>}
                  {(item.document?.article_url || item.document?.source_url || item.source_url) && (
                    <a href={item.document?.article_url || item.document?.source_url || item.source_url}
                      target="_blank" rel="noopener noreferrer" className="hover:underline"
                      style={{ color: 'var(--va-text-secondary)' }}>
                      Ouvrir la source
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-xl p-5" style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}
        data-testid="strategic-hypotheses-section">
        <p className="text-[11px] font-semibold uppercase tracking-widest mb-3" style={{ color: 'var(--va-text-muted)' }}>
          Hypothèses évaluées liées ({hypothesis_evaluations?.length ?? 0})
        </p>
        {!hypothesis_evaluations || hypothesis_evaluations.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Aucune évaluation d’hypothèse liée.</p>
        ) : (
          <ul className="space-y-2">
            {hypothesis_evaluations.map((evaluation: any) => (
              <li key={evaluation.id} className="rounded-lg p-3 flex flex-wrap items-center gap-3"
                style={{ background: 'var(--va-canvas)', border: '1px solid var(--va-border)' }}>
                <span className="text-xs font-semibold text-white">
                  {QCV_STATUS_LABEL[evaluation.status] ?? evaluation.status}
                </span>
                <span className="text-[11px]" style={{ color: 'var(--va-text-secondary)' }}>
                  QCV {evaluation.weighted_score != null ? Number(evaluation.weighted_score).toFixed(2) : '—'}
                  {' · '}{evaluation.exploitable_evidence_count ?? 0} preuve(s) exploitable(s)
                  {' · '}{evaluation.independent_evidence_count ?? 0} source(s) indép.
                </span>
                {evaluation.status_reason && (
                  <span className="text-[11px]" style={{ color: 'var(--va-text-muted)' }}>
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
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const { data: summary } = useQuery({
    queryKey: ['strategic-summary', projectId],
    queryFn: () => insightService.getStrategicSummary(projectId).then((r) => r.data),
    enabled: !!projectId,
  });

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
      setNotice({
        type: 'ok',
        text:
          `Génération terminée : ${r.created ?? 0} créé(s), ${r.skipped_existing ?? 0} déjà présent(s), ` +
          `${r.rejected_no_evidence ?? 0} rejeté(s) sans preuve, ${r.rejected_invalid_relation ?? 0} rejeté(s) relation invalide.`,
      });
      setPage(1);
      queryClient.invalidateQueries({ queryKey: ['strategic-insights', projectId] });
      queryClient.invalidateQueries({ queryKey: ['strategic-summary', projectId] });
    },
    onError: (err) => setNotice({ type: 'err', text: formatApiError(err, 'Échec de la génération des insights stratégiques.') }),
  });

  const statusMutation = useMutation({
    mutationFn: (nextStatus: 'PROPOSED' | 'VALIDATED' | 'REJECTED') =>
      insightService.updateStrategicStatus(projectId, selectedId!, nextStatus),
    onSuccess: (res) => {
      const updated = res.data;
      setNotice({
        type: 'ok',
        text: `Statut mis à jour : ${STATUS_LABEL[updated.status] ?? updated.status}.`,
      });
      queryClient.invalidateQueries({ queryKey: ['strategic-insight-detail', projectId, selectedId] });
      queryClient.invalidateQueries({ queryKey: ['strategic-insights', projectId] });
      queryClient.invalidateQueries({ queryKey: ['strategic-summary', projectId] });
    },
    onError: (err) => setNotice({ type: 'err', text: formatApiError(err, 'Impossible de modifier le statut (droits insuffisants ?).') }),
  });

  const rows = list?.data ?? [];
  const totalPages = list?.totalPages ?? 0;

  return (
    <div className="space-y-5" data-testid="strategic-panel">
      {/* Cartes de synthèse SWOT 2x2 / 4 colonnes */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {CATEGORIES.map((cat) => {
          const st = STRATEGIC_CATEGORY_STYLE[cat];
          const count = summary?.by_category?.[cat] ?? 0;
          const active = category === cat;
          return (
            <button
              key={cat}
              type="button"
              onClick={() => { setCategory(active ? '' : cat); setPage(1); setSelectedId(null); }}
              className="text-left rounded-xl p-4 border transition cursor-pointer"
              style={{
                background: active ? st.bg : 'var(--va-surface)',
                borderColor: active ? st.border : 'var(--va-border)',
              }}>
              <div className="flex items-center justify-between mb-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: st.color }}>
                  {STRATEGIC_CATEGORY_PLURAL[cat]}
                </span>
                <span className="text-xl font-bold text-white">{count}</span>
              </div>
              <p className="text-[11px] leading-snug" style={{ color: 'var(--va-text-muted)' }}>
                {STRATEGIC_CATEGORY_DESC[cat]}
              </p>
            </button>
          );
        })}
      </div>

      {/* Barre de filtres + action */}
      <div className="flex flex-wrap items-center gap-2">
        {['', ...CATEGORIES].map((value) => (
          <button key={value || 'ALL'}
            onClick={() => { setCategory(value); setPage(1); setSelectedId(null); }}
            className="text-xs px-3 py-1.5 rounded-lg font-semibold border cursor-pointer"
            style={category === value
              ? { background: '#A577FF', color: 'white', borderColor: '#A577FF' }
              : { background: 'var(--va-surface)', color: 'var(--va-text-secondary)', borderColor: 'var(--va-border)' }}>
            {value ? STRATEGIC_CATEGORY_LABEL[value] : `Toutes (${summary?.total ?? list?.total ?? 0})`}
          </button>
        ))}
        <button
          onClick={() => generateMutation.mutate()}
          disabled={generateMutation.isPending}
          className="text-xs px-3.5 py-1.5 rounded-lg font-semibold ml-auto cursor-pointer disabled:opacity-60"
          style={{ background: '#A577FF', color: 'white' }}
          data-testid="strategic-generate-button">
          {generateMutation.isPending ? 'Génération…' : 'Générer depuis les enrichissements'}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2" data-testid="strategic-status-filters">
        <span className="text-[10px] uppercase tracking-widest font-semibold" style={{ color: 'var(--va-text-muted)' }}>Statut</span>
        {['', ...STATUSES].map((value) => {
          const cnt = value ? summary?.by_status?.[value] : undefined;
          return (
            <button key={value || 'ANY'}
              onClick={() => { setStatus(value); setPage(1); setSelectedId(null); }}
              className="text-xs px-2.5 py-1 rounded-lg font-medium border cursor-pointer"
              style={status === value
                ? { background: 'var(--va-surface-elevated)', color: 'var(--va-text)', borderColor: '#A577FF' }
                : { background: 'transparent', color: 'var(--va-text-secondary)', borderColor: 'var(--va-border)' }}>
              {value ? `${STATUS_LABEL[value]}${cnt != null ? ` (${cnt})` : ''}` : 'Tous statuts'}
            </button>
          );
        })}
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
        <p className="text-xs py-10 text-center" style={{ color: 'var(--va-text-muted)' }} data-testid="strategic-loading">
          Chargement des insights stratégiques…
        </p>
      ) : isError ? (
        <div className="text-center py-10" data-testid="strategic-error">
          <p className="text-xs mb-2" style={{ color: 'var(--va-danger)' }}>Impossible de charger les insights stratégiques.</p>
          <button onClick={() => refetch()} className="text-xs px-3 py-1.5 rounded-lg border cursor-pointer"
            style={{ background: 'var(--va-surface)', color: 'var(--va-text-secondary)', borderColor: 'var(--va-border)' }}>Réessayer</button>
        </div>
      ) : rows.length === 0 ? (
        <p className="text-xs py-10 text-center rounded-xl border" style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)', color: 'var(--va-text-muted)' }} data-testid="strategic-empty">
          Aucun insight stratégique persisté{category ? ' pour cette catégorie' : ''}. Lancez la génération pour extraire les opportunités, menaces, risques et avantages vérifiés.
        </p>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-2">
            {rows.map((row: any) => {
              const sStyle = STATUS_STYLE[row.status] ?? STATUS_STYLE.PROPOSED;
              return (
                <button key={row.id} onClick={() => setSelectedId(row.id)}
                  className="w-full text-left rounded-xl p-4 border cursor-pointer transition hover:border-[var(--va-border)]"
                  style={{
                    background: 'var(--va-surface)',
                    borderColor: selectedId === row.id ? '#A577FF' : 'var(--va-border)',
                  }}
                  data-testid="strategic-insight-row">
                  <div className="flex items-center gap-2 mb-1.5">
                    <CategoryBadge category={row.category} />
                    {row.status && (
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded-full"
                        style={{ color: sStyle.color, background: sStyle.bg }}>
                        {STATUS_LABEL[row.status] ?? row.status}
                      </span>
                    )}
                  </div>
                  <p className="text-sm font-semibold text-white leading-snug">{row.title}</p>
                  <p className="text-xs mt-1 line-clamp-2" style={{ color: 'var(--va-text-secondary)' }}>{row.description}</p>
                  <p className="text-[11px] mt-2" style={{ color: 'var(--va-text-muted)' }}>
                    {row.evidence_links_count ?? 0} preuve(s) · {row.hypothesis_links_count ?? 0} hypothèse(s) évaluée(s) · {formatDate(row.created_at)}
                  </p>
                </button>
              );
            })}
            {totalPages > 1 && (
              <div className="flex items-center justify-between pt-2" data-testid="strategic-pagination">
                <button disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="text-xs px-3 py-1.5 rounded-lg border cursor-pointer disabled:opacity-40"
                  style={{ background: 'var(--va-surface)', color: 'var(--va-text-secondary)', borderColor: 'var(--va-border)' }}>
                  Précédent
                </button>
                <span className="text-[11px]" style={{ color: 'var(--va-text-muted)' }}>
                  Page {list?.page ?? page} / {totalPages}
                </span>
                <button disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="text-xs px-3 py-1.5 rounded-lg border cursor-pointer disabled:opacity-40"
                  style={{ background: 'var(--va-surface)', color: 'var(--va-text-secondary)', borderColor: 'var(--va-border)' }}>
                  Suivant
                </button>
              </div>
            )}
          </div>
          <div>
            {!selectedId ? (
              <p className="text-xs rounded-xl p-8 text-center border"
                style={{ background: 'var(--va-surface)', color: 'var(--va-text-muted)', borderColor: 'var(--va-border)' }}>
                Sélectionnez un insight pour consulter ses preuves vérifiées, ses hypothèses liées et l’arbitrer (Valider / Rejeter).
              </p>
            ) : detailLoading ? (
              <p className="text-xs py-8 text-center" style={{ color: 'var(--va-text-muted)' }}>Chargement du détail…</p>
            ) : detailError ? (
              <p className="text-xs py-8 text-center" style={{ color: 'var(--va-danger)' }}>Impossible de charger le détail de l’insight.</p>
            ) : (
              <StrategicInsightDetailCard
                detail={detail}
                onStatusChange={(nextStatus) => statusMutation.mutate(nextStatus)}
                updatingStatus={statusMutation.isPending}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
