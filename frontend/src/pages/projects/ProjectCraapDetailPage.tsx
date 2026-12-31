import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import Layout from '../../components/layout/Layout';
import CraapStateBadge from '../../components/craap/CraapStateBadge';
import CraapEffectiveStateBanner from '../../components/craap/CraapEffectiveStateBanner';
import CraapDimensionCard from '../../components/craap/CraapDimensionCard';
import CraapReviewHistory from '../../components/craap/CraapReviewHistory';
import CraapLlmButton from '../../components/craap/CraapLlmButton';
import CraapReviewForm from '../../components/craap/CraapReviewForm';
import {
  CraapErrorState,
  CraapLoadingState,
} from '../../components/craap/CraapStates';
import { useAuth } from '../../context/AuthContext';
import { useOrgRole } from '../../hooks/useOrgRole';
import { craapService, describeCraapError } from '../../services/craapService';
import { projectsService, qualificationService } from '../../services/api';
import {
  CRAAP_DIMENSION_ORDER,
  CRAAP_MONITORING_TYPE_LABEL,
  CRAAP_ORIGIN_LABEL,
  CRAAP_STATUS_LABEL,
  findReplacement,
  formatCraapDate,
} from '../../utils/craap';

export default function ProjectCraapDetailPage() {
  const { id: projectId, evaluationId } = useParams<{
    id: string;
    evaluationId: string;
  }>();
  const { user } = useAuth();
  const { role } = useOrgRole();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Source d'autorité pour la propriété du projet : données projet chargées
  // depuis l'API (backend authentifié), pas le simple type_utilisateur.
  const { data: project } = useQuery({
    queryKey: ['project', projectId],
    queryFn: () => projectsService.getById(projectId ?? '').then((r) => r.data),
    enabled: !!projectId,
  });

  // Miroir exact de CraapService.assertReviewPermission (backend) :
  // owner du projet (owner_user_id === utilisateur JWT) OU rôle org PROPRIETAIRE/MANAGER.
  // Le frontend est UX uniquement ; le backend reste source de vérité (403).
  const isProjectOwner =
    !!user?.id &&
    !!project?.owner_user_id &&
    project.owner_user_id === user.id;
  const canReview = isProjectOwner || role === 'PROPRIETAIRE' || role === 'MANAGER';

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['craap-evaluation-detail', projectId, evaluationId],
    queryFn: () =>
      craapService.getEvaluationDetail(projectId ?? '', evaluationId ?? ''),
    enabled: !!projectId && !!evaluationId,
  });

  // D18 : état de qualification ACTUEL, affiché séparément de la pertinence
  // enregistrée au moment de l'évaluation. Aucune écriture rétroactive.
  const processedItemId = data?.evaluations[0]?.processedItemId ?? null;
  const currentQualification = useQuery({
    queryKey: ['craap-current-qualification', projectId, processedItemId],
    queryFn: () =>
      qualificationService.getLatestForItem(projectId ?? '', processedItemId ?? ''),
    enabled: !!projectId && !!processedItemId,
    retry: false,
  });

  // P0.3 : signaux déterministes en lecture seule. Ce panneau n'appelle aucune
  // écriture et ne déclenche pas d'évaluation : il affiche les indicateurs
  // Currency/Relevance recalculés par le backend, distincts de la décision
  // humaine effective ci-dessus.
  const signals = useQuery({
    queryKey: ['craap-signals', projectId, processedItemId],
    queryFn: () =>
      craapService.getSignals(projectId ?? '', processedItemId ?? ''),
    enabled: !!projectId && !!processedItemId,
    retry: false,
  });

  const effectiveSelectedId = useMemo(() => {
    if (!data) return null;
    if (selectedId && data.evaluations.some((e) => e.id === selectedId)) {
      return selectedId;
    }
    if (data.effective.effectiveEvaluationId) {
      return data.effective.effectiveEvaluationId;
    }
    const latest = [...data.evaluations].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    )[0];
    return latest?.id ?? null;
  }, [data, selectedId]);

  const selectedEvaluation = useMemo(
    () => data?.evaluations.find((e) => e.id === effectiveSelectedId) ?? null,
    [data, effectiveSelectedId],
  );

  const replacementId = useMemo(() => {
    if (!data || !selectedEvaluation) return null;
    return findReplacement(
      selectedEvaluation.id,
      data.effective.reviews,
      data.evaluations,
    );
  }, [data, selectedEvaluation]);

  return (
    <Layout>
      <div className="p-4 sm:p-8 max-w-6xl mx-auto">
        <div
          className="flex items-center gap-2 mb-6 text-xs"
          style={{ color: 'var(--va-text-muted)' }}
        >
          <Link to="/projects" className="hover:text-white transition">
            Projets
          </Link>
          <span>/</span>
          <Link to={`/projects/${projectId}`} className="hover:text-white transition">
            Projet
          </Link>
          <span>/</span>
          <Link
            to={`/projects/${projectId}/craap`}
            className="hover:text-white transition"
          >
            CRAAP
          </Link>
          <span>/</span>
          <span style={{ color: 'var(--va-text)' }}>Détail de l’évaluation</span>
        </div>

        {isLoading ? (
          <CraapLoadingState label="Chargement de l’évaluation CRAAP…" />
        ) : isError ? (
          <CraapErrorState
            message={describeCraapError(error).message}
            onRetry={() => refetch()}
          />
        ) : !data || !selectedEvaluation ? (
          <CraapErrorState
            message="Aucune évaluation disponible pour ce document."
            onRetry={() => refetch()}
          />
        ) : (
          <>
            {/* En-tête document */}
            <div className="mb-6">
              <h1 className="text-2xl font-bold text-white">
                {data.document.title}
              </h1>
              <p className="text-sm mt-1" style={{ color: 'var(--va-text-muted)' }}>
                {data.document.sourceName} ·{' '}
                {CRAAP_MONITORING_TYPE_LABEL[data.document.monitoringType] ??
                  data.document.monitoringType}{' '}
                · Publié le {formatCraapDate(data.document.publishedAt)}
              </p>
            </div>

            <CraapEffectiveStateBanner effective={data.effective} />

            {(data.effective.resolutionIssue ||
              (data.effective.supersededEdges?.length ?? 0) > 0) && (
              <div
                className="mb-6 rounded-2xl p-4 text-xs space-y-1"
                style={{
                  background: 'rgba(239,68,68,0.08)',
                  border: '1px solid rgba(239,68,68,0.25)',
                  color: 'var(--va-danger)',
                }}
                data-testid="craap-resolution-diagnostics"
              >
                {data.effective.resolutionIssue && (
                  <p>
                    Anomalie de résolution : {data.effective.resolutionIssue}
                    {data.effective.resolutionDetail
                      ? ` (${data.effective.resolutionDetail})`
                      : ''}
                    . Aucune évaluation effective n’est affichée.
                  </p>
                )}
                {(data.effective.supersededEdges ?? []).map((edge) => (
                  <p key={`${edge.originId}-${edge.targetId}-${edge.createdAt}`}>
                    Arête écartée : {edge.originId} → {edge.targetId ?? '—'}
                  </p>
                ))}
              </div>
            )}

            {/* Sélection de l'évaluation (courante ou précédentes) */}
            <section
              className="rounded-2xl p-4 mb-6"
              style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}
              data-testid="craap-evaluation-selector"
            >
              <h2 className="text-sm font-bold text-white mb-2">
                Évaluations du document
              </h2>
              <p className="text-[11px] mb-3" style={{ color: 'var(--va-text-muted)' }}>
                Les évaluations précédentes restent consultables dans
                l’historique.
              </p>
              <div className="flex flex-wrap gap-2">
                {[...data.evaluations]
                  .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
                  .map((evaluation, index) => {
                    const isSelected = evaluation.id === selectedEvaluation.id;
                    const isEffective =
                      data.effective.effectiveEvaluationId === evaluation.id;
                    const replacedBy = findReplacement(
                      evaluation.id,
                      data.effective.reviews,
                      data.evaluations,
                    );
                    return (
                      <button
                        key={evaluation.id}
                        type="button"
                        onClick={() => setSelectedId(evaluation.id)}
                        className="text-left text-xs px-3 py-2 rounded-xl transition"
                        style={
                          isSelected
                            ? {
                                background: 'var(--gradient-soft)',
                                color: 'white',
                                border: '1px solid #A577FF',
                              }
                            : {
                                background: 'var(--va-surface-sunken)',
                                color: 'var(--va-text-secondary)',
                                border: '1px solid var(--va-border)',
                              }
                        }
                        data-testid={`craap-eval-tab-${evaluation.id}`}
                      >
                        <span className="block font-semibold">
                          Évaluation {index + 1} ·{' '}
                          {CRAAP_ORIGIN_LABEL[evaluation.origin] ?? evaluation.origin}
                        </span>
                        <span className="block text-[10px] opacity-80 mt-0.5">
                          {formatCraapDate(evaluation.createdAt)}
                          {isEffective ? ' · effective' : ''}
                          {replacedBy ? ' · remplacée' : ''}
                        </span>
                      </button>
                    );
                  })}
              </div>
            </section>

            {/* Détail de l'évaluation sélectionnée */}
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <h2 className="text-sm font-bold text-white">
                Détail de l’évaluation sélectionnée
              </h2>
              <span className="text-[11px]" style={{ color: 'var(--va-text-muted)' }}>
                {selectedEvaluation.id}
              </span>
              {data.effective.effectiveEvaluationId === selectedEvaluation.id && (
                <CraapStateBadge state={data.effective.state} />
              )}
              {replacementId && (
                <span
                  className="text-[11px] px-2 py-0.5 rounded-full"
                  style={{
                    color: 'var(--va-warning)',
                    background: 'rgba(251,191,36,0.12)',
                    border: '1px solid rgba(251,191,36,0.3)',
                  }}
                  data-testid="craap-replaced-badge"
                >
                  Remplacée par {replacementId}
                </span>
              )}
            </div>

            {replacementId && (
              <div
                className="mb-4 rounded-xl px-4 py-3 text-xs flex flex-wrap items-center gap-3"
                style={{
                  background: 'rgba(251,191,36,0.08)',
                  border: '1px solid rgba(251,191,36,0.25)',
                  color: 'var(--va-warning)',
                }}
              >
                <span>
                  Cette évaluation a été remplacée par la correction{' '}
                  {replacementId}. Elle reste consultable mais ne peut plus
                  recevoir de review.
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedId(replacementId)}
                  className="text-xs font-semibold px-3 py-1.5 rounded-lg"
                  style={{
                    background: 'var(--va-surface-sunken)',
                    color: 'var(--va-text-secondary)',
                    border: '1px solid var(--va-border)',
                  }}
                >
                  Ouvrir l’évaluation corrigée
                </button>
              </div>
            )}

            {canReview && (
              <CraapLlmButton
                projectId={projectId ?? ''}
                processedItemId={selectedEvaluation.processedItemId}
              />
            )}

            <div className="mb-6">
              <CraapReviewForm
                key={selectedEvaluation.id}
                evaluation={selectedEvaluation}
                reviews={data.effective.reviews}
                evaluations={data.evaluations}
                role={role}
                canReview={canReview}
                projectId={projectId ?? ''}
                processedItemId={selectedEvaluation.processedItemId}
              />
            </div>

            <div
              className="mb-4 rounded-2xl p-4 text-xs grid grid-cols-1 sm:grid-cols-3 gap-2"
              style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}
            >
              <div>
                <p style={{ color: 'var(--va-text-muted)' }}>Origine de l’évaluation</p>
                <p style={{ color: 'var(--va-text)' }}>
                  {CRAAP_ORIGIN_LABEL[selectedEvaluation.origin] ??
                    selectedEvaluation.origin}{' '}
                  ({selectedEvaluation.origin})
                </p>
              </div>
              <div>
                <p style={{ color: 'var(--va-text-muted)' }}>Créée le</p>
                <p style={{ color: 'var(--va-text)' }}>
                  {formatCraapDate(selectedEvaluation.createdAt)}
                </p>
              </div>
              <div>
                <p style={{ color: 'var(--va-text-muted)' }}>Version des règles</p>
                <p style={{ color: 'var(--va-text)' }}>
                  {selectedEvaluation.rulesetVersion}
                </p>
              </div>
            </div>

            <p
              className="text-[11px] mb-3"
              style={{ color: 'var(--va-text-muted)' }}
            >
              Statut UNKNOWN ou NOT_APPLICABLE : aucun score n’est affiché (jamais
              0 par défaut). Aucun score CRAAP global n’est calculé.
            </p>

            {/* D18 : pertinence enregistrée vs qualification actuelle */}
            <div
              className="mb-4 rounded-2xl p-4 text-xs grid grid-cols-1 sm:grid-cols-2 gap-3"
              style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}
              data-testid="craap-relevance-vs-qualification"
            >
              <div>
                <p style={{ color: 'var(--va-text-muted)' }}>
                  Pertinence enregistrée au moment de l’évaluation
                </p>
                <p style={{ color: 'var(--va-text)' }}>
                  {CRAAP_STATUS_LABEL[selectedEvaluation.relevance.status]}
                  {selectedEvaluation.relevance.status === 'KNOWN'
                    ? ` · score ${selectedEvaluation.relevance.score}`
                    : ''}
                </p>
                <p style={{ color: 'var(--va-text-muted)' }}>
                  Qualification : {selectedEvaluation.qualificationId ?? 'aucune'}
                </p>
              </div>
              <div>
                <p style={{ color: 'var(--va-text-muted)' }}>
                  État de qualification actuel du document
                </p>
                <p style={{ color: 'var(--va-text)' }}>
                  {currentQualification.isLoading
                    ? 'chargement…'
                    : currentQualification.isError
                      ? 'aucune qualification courante'
                      : (currentQualification.data?.data?.decision ?? '—')}
                </p>
                <p style={{ color: 'var(--va-text-muted)' }}>
                  L’évaluation historique n’est jamais réécrite : une
                  requalification ne modifie pas son score.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
              {CRAAP_DIMENSION_ORDER.map((name) => (
                <CraapDimensionCard
                  key={name}
                  name={name}
                  dimension={selectedEvaluation[name]}
                />
              ))}
            </div>

            {/* P0.3 : signaux déterministes, jamais une décision CRAAP. */}
            <section
              className="rounded-2xl p-4 mb-6 text-xs"
              style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}
              data-testid="craap-signals-panel"
            >
              <div className="flex flex-wrap items-baseline gap-2 mb-2">
                <h2 className="text-sm font-bold text-white">
                  Signaux déterministes (lecture seule)
                </h2>
                <span style={{ color: 'var(--va-text-muted)' }}>
                  Indications Currency / Relevance recalculées par le serveur —
                  elles ne constituent pas une évaluation ni une décision CRAAP.
                </span>
              </div>
              {signals.isLoading ? (
                <p style={{ color: 'var(--va-text-secondary)' }}>Chargement des signaux…</p>
              ) : signals.isError ? (
                <p style={{ color: 'var(--va-danger)' }}>
                  Signaux indisponibles : {describeCraapError(signals.error).message}
                </p>
              ) : !signals.data ? (
                <p style={{ color: 'var(--va-text-secondary)' }}>Aucun signal disponible.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {(['currency', 'relevance'] as const).map((name) => {
                    const result = signals.data[name];
                    return (
                      <div
                        key={name}
                        className="rounded-xl p-3"
                        style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}
                        data-testid={`craap-signal-${name}`}
                      >
                        <p className="font-semibold text-white capitalize">{name}</p>
                        <p style={{ color: 'var(--va-text)' }}>
                          {CRAAP_STATUS_LABEL[result.status]}
                          {result.status === 'KNOWN' && result.score !== null
                            ? ` · score ${result.score}`
                            : ''}
                        </p>
                        <p style={{ color: 'var(--va-text-secondary)' }}>{result.rationale}</p>
                      </div>
                    );
                  })}
                  <div className="sm:col-span-2" style={{ color: 'var(--va-text-muted)' }}>
                    <p>
                      Versions : règles {signals.data.rulesetVersion} · profils{' '}
                      {signals.data.currencyProfilesVersion}
                    </p>
                    <p>
                      Qualification utilisée :{' '}
                      {signals.data.qualificationId ?? 'aucune'}
                    </p>
                    {signals.data.unknowns.length > 0 && (
                      <p>Inconnues : {signals.data.unknowns.join(', ')}</p>
                    )}
                    {signals.data.limitations.length > 0 && (
                      <p>Limites : {signals.data.limitations.join(', ')}</p>
                    )}
                  </div>
                </div>
              )}
            </section>

            {(selectedEvaluation.unknowns.length > 0 ||
              selectedEvaluation.limitations.length > 0) && (
              <div
                className="rounded-2xl p-4 mb-6 text-xs space-y-2"
                style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}
              >
                {selectedEvaluation.unknowns.length > 0 && (
                  <div>
                    <p className="font-semibold text-white mb-1">
                      Inconnues déclarées
                    </p>
                    <p style={{ color: 'var(--va-text-secondary)' }}>
                      {selectedEvaluation.unknowns.join(', ')}
                    </p>
                  </div>
                )}
                {selectedEvaluation.limitations.length > 0 && (
                  <div>
                    <p className="font-semibold text-white mb-1">Limites</p>
                    <ul style={{ color: 'var(--va-text-secondary)' }} className="list-disc pl-4">
                      {selectedEvaluation.limitations.map((limitation, index) => (
                        <li key={index}>{limitation}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}


            <CraapReviewHistory
              reviews={data.effective.reviews}
              evaluations={data.evaluations}
            />
          </>
        )}
      </div>
    </Layout>
  );
}
