/**
 * Premier consommateur CRAAP dans la consultation d'un document.
 *
 * Affichage seul : cinq dimensions séparées, aucune fusion avec la
 * Qualification ou le QCV, aucun score global, aucune écriture.
 * Un document sans évaluation reste explicitement « Non évalué ».
 */
import { Link } from 'react-router-dom';
import type { CraapEvaluation } from '../../types/craap';
import {
  CRAAP_DIMENSION_ORDER,
  CRAAP_ORIGIN_LABEL,
  formatCraapDate,
  pickLatestEvaluation,
} from '../../utils/craap';
import CraapDimensionCard from './CraapDimensionCard';

export default function CraapDocumentPanel({
  evaluations,
  isLoading,
  errorMessage,
  onRetry,
  onEvaluate,
  isEvaluating = false,
  projectId,
}: {
  evaluations: CraapEvaluation[];
  isLoading: boolean;
  errorMessage: string | null;
  onRetry?: () => void;
  onEvaluate?: () => void;
  isEvaluating?: boolean;
  projectId: string;
}) {
  return (
    <section
      className="mt-5 rounded-2xl p-4"
      style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}
      data-testid="craap-document-panel"
    >
      <div className="flex items-start justify-between gap-3 mb-3">
        <div>
          <p
            className="text-[10px] font-bold uppercase tracking-widest"
            style={{ color: 'var(--va-text-muted)' }}
          >
            Évaluation CRAAP
          </p>
          <p className="text-[11px] mt-0.5" style={{ color: 'var(--va-text-muted)' }}>
            Indicateur distinct de la Qualification et du QCV. Aucun score
            global n’est calculé.
          </p>
        </div>
      </div>

      {isLoading ? (
        <p
          className="text-xs py-3"
          style={{ color: 'var(--va-text-muted)' }}
          data-testid="craap-document-loading"
        >
          Chargement de l’évaluation CRAAP…
        </p>
      ) : errorMessage ? (
        <div
          className="rounded-xl px-3 py-3 text-xs"
          style={{
            background: 'rgba(239,68,68,0.08)',
            border: '1px solid rgba(239,68,68,0.25)',
            color: 'var(--va-danger)',
          }}
          data-testid="craap-document-error"
        >
          <p className="font-semibold">Évaluation CRAAP indisponible</p>
          <p className="mt-1">{errorMessage}</p>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="mt-2 px-2.5 py-1 rounded-lg"
              style={{
                background: 'var(--va-surface)',
                color: 'var(--va-text-secondary)',
                border: '1px solid var(--va-border)',
              }}
            >
              Réessayer
            </button>
          )}
        </div>
      ) : evaluations.length === 0 ? (
        <div data-testid="craap-document-empty">
          <span
            className="inline-flex items-center text-[10px] font-bold px-2 py-0.5 rounded-full"
            style={{
              background: 'rgba(156,163,175,0.1)',
              color: 'var(--va-text-secondary)',
              border: '1px solid rgba(156,163,175,0.25)',
            }}
          >
            Non évalué
          </span>
          <p className="text-xs mt-2" style={{ color: 'var(--va-text-muted)' }}>
            Ce document n’a aucune évaluation CRAAP. L’absence d’évaluation
            n’est pas une mauvaise évaluation.
          </p>
          {onEvaluate && (
            <button
              type="button"
              onClick={onEvaluate}
              disabled={isEvaluating}
              className="mt-3 text-xs font-semibold px-3 py-1.5 rounded-xl disabled:opacity-50"
              style={{
                background: 'var(--gradient-soft)',
                color: 'var(--va-text)',
                border: '1px solid var(--va-border)',
              }}
              data-testid="craap-document-evaluate"
            >
              {isEvaluating ? 'Évaluation en cours…' : 'Lancer l’évaluation CRAAP'}
            </button>
          )}
        </div>
      ) : (
        (() => {
          const latest = pickLatestEvaluation(evaluations);
          if (!latest) return null;
          return (
            <div>
              <div className="flex flex-wrap items-center gap-2 mb-3">
                <span
                  className="inline-flex items-center text-[10px] font-bold px-2 py-0.5 rounded-full"
                  style={{
                    background: 'rgba(16,185,129,0.12)',
                    color: 'var(--va-success)',
                    border: '1px solid rgba(16,185,129,0.3)',
                  }}
                  data-testid="craap-document-evaluated"
                >
                  Évalué
                </span>
                <span className="text-[11px]" style={{ color: 'var(--va-text-muted)' }}>
                  Évaluée le {formatCraapDate(latest.createdAt)}
                </span>
                <span className="text-[11px]" style={{ color: 'var(--va-text-muted)' }}>
                  Règles : {latest.rulesetVersion}
                </span>
                <span className="text-[11px]" style={{ color: 'var(--va-text-muted)' }}>
                  Origine : {CRAAP_ORIGIN_LABEL[latest.origin] ?? latest.origin}
                </span>
                <Link
                  to={`/projects/${projectId}/craap/evaluations/${latest.id}`}
                  className="text-[11px] hover:underline ml-auto"
                  style={{ color: 'var(--va-text-secondary)' }}
                >
                  Voir le détail CRAAP
                </Link>
                {onEvaluate && (
                  <button
                    type="button"
                    onClick={onEvaluate}
                    disabled={isEvaluating}
                    className="text-[11px] hover:underline disabled:opacity-50"
                    style={{ color: 'var(--va-text-secondary)' }}
                    data-testid="craap-document-reevaluate"
                  >
                    {isEvaluating ? 'Évaluation…' : 'Réévaluer'}
                  </button>
                )}
              </div>

              {evaluations.length > 1 && (
                <p
                  className="text-[11px] mb-3"
                  style={{ color: 'var(--va-text-muted)' }}
                  data-testid="craap-document-history-note"
                >
                  {evaluations.length} évaluations historiques conservées — la
                  plus récente est affichée.
                </p>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {CRAAP_DIMENSION_ORDER.map((name) => (
                  <CraapDimensionCard
                    key={name}
                    name={name}
                    dimension={latest[name]}
                  />
                ))}
              </div>
            </div>
          );
        })()
      )}
    </section>
  );
}
