import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Line, LineChart, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import Layout from '../../components/layout/Layout';
import CraapStateBadge from '../../components/craap/CraapStateBadge';
import {
  CraapEmptyState,
  CraapErrorState,
  CraapLoadingState,
} from '../../components/craap/CraapStates';
import { craapService, describeCraapError } from '../../services/craapService';
import type {
  CraapEffectiveStateValue,
  CraapListFilters,
  CraapMonitoringTypeValue,
} from '../../types/craap';
import {
  CRAAP_EFFECTIVE_STATES,
  CRAAP_MONITORING_TYPES,
  CRAAP_MONITORING_TYPE_LABEL,
  CRAAP_STATE_LABEL,
  formatCraapDate,
} from '../../utils/craap';

const cardStyle: React.CSSProperties = {
  background: 'var(--va-surface)',
  border: '1px solid #D6CBFA',
  borderRadius: '1rem',
  padding: '1.25rem',
};

const SELECT_STYLE: React.CSSProperties = {
  background: 'var(--va-surface-sunken)',
  color: '#4B2E9E',
  border: '1px solid #D6CBFA',
};

const PAGE_LIMIT = 20;

export default function ProjectCraapPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const [stateFilter, setStateFilter] = useState<CraapEffectiveStateValue | ''>('');
  const [monitoringFilter, setMonitoringFilter] = useState<CraapMonitoringTypeValue | ''>('');
  const [page, setPage] = useState(1);

  const filters: CraapListFilters = useMemo(
    () => ({
      state: stateFilter || undefined,
      monitoringType: monitoringFilter || undefined,
    }),
    [stateFilter, monitoringFilter],
  );

  const { data, isLoading, isFetching, isError, error, refetch } = useQuery({
    queryKey: ['craap-evaluations', projectId, filters, page],
    queryFn: () =>
      craapService.listEvaluations(projectId ?? '', filters, page, PAGE_LIMIT),
    enabled: !!projectId,
  });
  const { data: reliability } = useQuery({
    queryKey: ['craap-reliability', projectId],
    queryFn: () => craapService.getReliability(projectId!).then((response) => response.data),
    enabled: !!projectId,
  });

  const rows = useMemo(() => data?.data ?? [], [data]);
  const hasFilters = !!stateFilter || !!monitoringFilter;
  const errorInfo = isError ? describeCraapError(error) : null;

  // Compteurs serveur : calculés sur tous les documents évalués du projet,
  // jamais sur la seule page courante.
  const stateCounts: Record<CraapEffectiveStateValue, number> = data?.counts ?? {
    NO_REVIEWS: 0,
    VALIDATED: 0,
    REJECTED: 0,
    CORRECTED: 0,
  };
  const total = data?.total ?? 0;
  const totalPages = data?.totalPages ?? 0;

  return (
    <Layout>
      <div className="p-4 sm:p-8 max-w-6xl mx-auto">
        <div
          className="flex items-center gap-2 mb-6 text-xs"
          style={{ color: '#5F5880' }}
        >
          <Link to="/projects" className="hover:text-white transition">
            Projets
          </Link>
          <span>/</span>
          <Link to={`/projects/${projectId}`} className="hover:text-white transition">
            Projet
          </Link>
          <span>/</span>
          <span style={{ color: '#150A35' }}>CRAAP</span>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl font-bold text-white">Évaluations CRAAP</h1>
            <p className="text-sm mt-1" style={{ color: '#5F5880' }}>
              Cinq dimensions (Currency, Relevance, Authority, Accuracy, Purpose).
              Aucun score CRAAP global n’est calculé.
            </p>
          </div>
        </div>

        {/* Compteurs par état effectif */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          {CRAAP_EFFECTIVE_STATES.map((state) => (
            <div key={state} style={cardStyle}>
              <p className="text-xs mb-2" style={{ color: '#5F5880' }}>
                {CRAAP_STATE_LABEL[state]}
              </p>
              <CraapStateBadge state={state} />
              <p className="text-2xl font-bold text-white mt-2">
                {stateCounts[state]}
              </p>
            </div>
          ))}
        </div>

        <section className="grid grid-cols-1 xl:grid-cols-2 gap-4 mb-6">
          <div className="p-5 rounded-2xl" style={cardStyle}>
            <h2 className="text-sm font-bold" style={{ color: '#150A35' }}>Fiabilité inter-juges · kappa pondéré</h2>
            <p className="text-[11px] mt-1" style={{ color: '#5F5880' }}>Calculé sur les documents avec deux évaluations humaines par des comptes différents; les notes 0, 1, 2 sont traitées comme ordinales.</p>
            <div className="grid grid-cols-2 gap-2 mt-3">{Object.entries(reliability?.interRater?.dimensions ?? {}).map(([name, value]: [string, any]) => <div key={name} className="p-2 rounded-lg" style={{ background: 'var(--va-surface-sunken)' }}><p className="text-[10px] uppercase" style={{ color: '#6E6794' }}>{name}</p><p className="text-sm font-bold" style={{ color: '#150A35' }}>{value.kappa === null ? 'Données insuffisantes' : `κ = ${Number(value.kappa).toFixed(2)}`}</p><p className="text-[10px]" style={{ color: '#5F5880' }}>{value.pairedDocuments} paire(s)</p></div>)}</div>
            <p className="text-[10px] mt-2" style={{ color: '#6E6794' }}>Kappa moyen : {reliability?.interRater?.meanKappa == null ? 'indisponible' : Number(reliability.interRater.meanKappa).toFixed(2)} · Documents appariés : {reliability?.interRater?.pairedDocuments ?? 0}</p>
          </div>
          <div className="p-5 rounded-2xl" style={cardStyle}>
            <h2 className="text-sm font-bold" style={{ color: '#150A35' }}>Calibrage Brier et péremption</h2>
            <p className="text-[11px] mt-1" style={{ color: '#5F5880' }}>Brier prédit l’acceptation de la revue humaine à partir du score CRAAP normalisé; il ne mesure pas la vérité factuelle.</p>
            <p className="text-xs mt-2" style={{ color: '#150A35' }}>Score de Brier : <strong>{reliability?.brier?.score == null ? 'indisponible' : Number(reliability.brier.score).toFixed(3)}</strong> · n = {reliability?.brier?.samples ?? 0}</p>
            {reliability?.decayCurves?.length > 0 && <div className="h-44 mt-2"><ResponsiveContainer width="100%" height="100%"><LineChart data={reliability.decayCurves[0].points.map((point: any, index: number) => ({ days: point.days, ...Object.fromEntries(reliability.decayCurves.map((curve: any) => [curve.type, curve.points[index]?.residual])) }))}><XAxis dataKey="days" tick={{ fontSize: 9 }} /><YAxis domain={[0, 1]} tick={{ fontSize: 9 }} /><Tooltip /><Legend wrapperStyle={{ fontSize: 9 }} />{reliability.decayCurves.map((curve: any, index: number) => <Line key={curve.type} type="monotone" dataKey={curve.type} dot={false} stroke={['#6D3FD9', '#047857', '#B91C1C', '#D97706', '#0E7490'][index % 5]} />)}</LineChart></ResponsiveContainer></div>}
            <p className="text-[10px] mt-1" style={{ color: '#6E6794' }}>{reliability?.methodology}</p>
          </div>
        </section>

        {/* Filtres */}
        <div style={{ ...cardStyle, marginBottom: '1.5rem' }}>
          <div className="flex flex-wrap items-end gap-4">
            <label className="text-[11px]" style={{ color: '#4B2E9E' }}>
              État effectif
              <select
                value={stateFilter}
                onChange={(event) => {
                  setStateFilter(event.target.value as CraapEffectiveStateValue | '');
                  setPage(1);
                }}
                className="block mt-1 text-xs px-3 py-1.5 rounded-xl"
                style={SELECT_STYLE}
                data-testid="craap-filter-state"
              >
                <option value="">Tous les états</option>
                {CRAAP_EFFECTIVE_STATES.map((state) => (
                  <option key={state} value={state}>
                    {CRAAP_STATE_LABEL[state]} ({state})
                  </option>
                ))}
              </select>
            </label>

            <label className="text-[11px]" style={{ color: '#4B2E9E' }}>
              Type de veille
              <select
                value={monitoringFilter}
                onChange={(event) => {
                  setMonitoringFilter(event.target.value as CraapMonitoringTypeValue | '');
                  setPage(1);
                }}
                className="block mt-1 text-xs px-3 py-1.5 rounded-xl"
                style={SELECT_STYLE}
                data-testid="craap-filter-monitoring"
              >
                <option value="">Tous les types</option>
                {CRAAP_MONITORING_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {CRAAP_MONITORING_TYPE_LABEL[type]}
                  </option>
                ))}
              </select>
            </label>

            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setStateFilter('');
                  setMonitoringFilter('');
                  setPage(1);
                }}
                className="text-xs px-2 py-1.5"
                style={{ color: '#5F5880' }}
              >
                Réinitialiser
              </button>
            )}
          </div>
          <p className="text-[11px] mt-3" style={{ color: '#6E6794' }}>
            Seuls les documents ayant une évaluation CRAAP apparaissent. Les
            compteurs portent sur tous les documents évalués du projet.
          </p>
        </div>

        {isLoading ? (
          <CraapLoadingState />
        ) : isError ? (
          <CraapErrorState
            message={errorInfo?.message ?? 'Impossible de charger les évaluations CRAAP.'}
            onRetry={() => refetch()}
          />
        ) : rows.length === 0 ? (
          <CraapEmptyState
            title={
              hasFilters
                ? 'Aucun document ne correspond aux filtres'
                : 'Aucune évaluation CRAAP'
            }
            description={
              hasFilters
                ? 'Modifiez ou réinitialisez les filtres.'
                : 'Aucun document évalué pour le moment.'
            }
          />
        ) : (
          <div
            className="rounded-2xl overflow-hidden"
            style={{ background: 'var(--va-surface)', border: '1px solid #D6CBFA' }}
            data-testid="craap-list"
          >
            <div
              className="hidden md:grid px-5 py-3 text-[10px] font-bold uppercase tracking-widest"
              style={{
                gridTemplateColumns: '2fr 1fr 1fr 120px 130px',
                color: '#6E6794',
                borderBottom: '1px solid #D6CBFA',
                background: 'var(--va-surface-sunken)',
              }}
            >
              <span>Document</span>
              <span>Type de veille</span>
              <span>Publié le</span>
              <span>État effectif</span>
              <span>Dernière évaluation</span>
            </div>

            {rows.map((row) => (
              <Link
                key={row.id}
                to={`/projects/${projectId}/craap/evaluations/${row.evaluationId}`}
                className="grid grid-cols-1 md:grid-cols-[2fr_1fr_1fr_120px_130px] gap-2 px-5 py-4 items-center hover:bg-violet-500/10 transition"
                style={{ borderBottom: '1px solid #D6CBFA' }}
                data-testid={`craap-row-${row.id}`}
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white leading-snug mb-0.5">
                    {row.title}
                  </p>
                  <p className="text-xs" style={{ color: '#5F5880' }}>
                    {row.sourceName}
                  </p>
                </div>
                <div className="text-xs" style={{ color: '#4B2E9E' }}>
                  {CRAAP_MONITORING_TYPE_LABEL[row.monitoringType] ??
                    row.monitoringType}
                </div>
                <div className="text-xs" style={{ color: '#4B2E9E' }}>
                  {formatCraapDate(row.publishedAt)}
                </div>
                <div>
                  <CraapStateBadge state={row.effectiveState} />
                </div>
                <div className="text-xs" style={{ color: '#5F5880' }}>
                  {formatCraapDate(row.evaluatedAt)}
                </div>
              </Link>
            ))}
          </div>
        )}

        {/* Pagination serveur : une requête par page, filtres appliqués côté API. */}
        {!isLoading && !isError && rows.length > 0 && (
          <div
            className="flex flex-wrap items-center justify-between gap-3 mt-4"
            data-testid="craap-pagination"
          >
            <p className="text-xs" style={{ color: '#5F5880' }}>
              {total} document{total > 1 ? 's' : ''} évalué{total > 1 ? 's' : ''}
              {hasFilters ? ' (filtres appliqués)' : ''} — page {page} /{' '}
              {Math.max(totalPages, 1)}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPage((current) => Math.max(current - 1, 1))}
                disabled={page <= 1 || isFetching}
                className="text-xs px-3 py-1.5 rounded-xl disabled:opacity-40"
                style={SELECT_STYLE}
                data-testid="craap-page-prev"
              >
                Précédent
              </button>
              <button
                type="button"
                onClick={() => setPage((current) => current + 1)}
                disabled={page >= totalPages || isFetching}
                className="text-xs px-3 py-1.5 rounded-xl disabled:opacity-40"
                style={SELECT_STYLE}
                data-testid="craap-page-next"
              >
                Suivant
              </button>
            </div>
          </div>
        )}
      </div>
    </Layout>
  );
}
