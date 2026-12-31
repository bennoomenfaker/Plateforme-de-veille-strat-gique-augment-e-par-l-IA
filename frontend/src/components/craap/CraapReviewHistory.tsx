import type { CraapEvaluation, CraapReview } from '../../types/craap';
import {
  CRAAP_ACTION_LABEL,
  formatCraapDate,
  sortReviews,
} from '../../utils/craap';

const ACTION_STYLE: Record<string, { color: string; bg: string; border: string }> = {
  VALIDATED: {
    color: 'var(--va-success)',
    bg: 'rgba(16,185,129,0.12)',
    border: 'rgba(16,185,129,0.3)',
  },
  REJECTED: {
    color: 'var(--va-danger)',
    bg: 'rgba(239,68,68,0.12)',
    border: 'rgba(239,68,68,0.3)',
  },
  CORRECTED: {
    color: 'var(--va-warning)',
    bg: 'rgba(251,191,36,0.12)',
    border: 'rgba(251,191,36,0.3)',
  },
};

/**
 * Historique complet des reviews (R1) : created_at ASC puis id ASC.
 * Aucune review n'est masquée ni modifiée.
 */
export default function CraapReviewHistory({
  reviews,
  evaluations = [],
}: {
  reviews: readonly CraapReview[];
  evaluations?: readonly CraapEvaluation[];
}) {
  const sorted = sortReviews(reviews);

  return (
    <section
      className="rounded-2xl p-4"
      style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}
      data-testid="craap-review-history"
    >
      <h2 className="text-sm font-bold text-white mb-0.5">
        Historique des reviews
      </h2>
      <p className="text-[11px] mb-4" style={{ color: 'var(--va-text-muted)' }}>
        Ordre chronologique (date croissante, puis identifiant). Historique
        conservé sans suppression.
      </p>

      {sorted.length === 0 ? (
        <p className="text-xs py-4" style={{ color: 'var(--va-text-muted)' }}>
          Aucune review enregistrée pour ce document.
        </p>
      ) : (
        <ol className="space-y-3">
          {sorted.map((review) => {
            const style = ACTION_STYLE[review.action];
            const corrected = review.correctedEvaluationId
              ? evaluations.find((e) => e.id === review.correctedEvaluationId)
              : null;
            return (
              <li
                key={review.id}
                className="rounded-xl p-3"
                style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}
                data-testid={`craap-review-${review.id}`}
              >
                <div className="flex flex-wrap items-center gap-2 mb-1.5">
                  <span
                    className="text-[11px] font-semibold px-2 py-0.5 rounded-full"
                    style={{
                      color: style.color,
                      background: style.bg,
                      border: `1px solid ${style.border}`,
                    }}
                  >
                    {CRAAP_ACTION_LABEL[review.action]}
                  </span>
                  <span className="text-xs text-white">
                    {review.reviewerName || review.reviewerUserId}
                  </span>
                  <span className="text-[11px] ml-auto" style={{ color: 'var(--va-text-muted)' }}>
                    {formatCraapDate(review.createdAt)}
                  </span>
                </div>
                <p className="text-xs" style={{ color: 'var(--va-text)' }}>
                  {review.comment || 'Aucun commentaire.'}
                </p>
                <p className="text-[10px] mt-1.5" style={{ color: 'var(--va-text-muted)' }}>
                  Évaluation d’origine : {review.craapEvaluationId}
                </p>
                {review.correctedEvaluationId && (
                  <p className="text-[10px] mt-0.5" style={{ color: 'var(--va-text-muted)' }}>
                    Évaluation corrigée : {review.correctedEvaluationId}
                    {corrected ? ` (${corrected.origin})` : ''}
                  </p>
                )}
                <p className="text-[10px] mt-1" style={{ color: 'var(--va-text-muted)' }}>
                  Clé d’idempotence : {review.idempotencyKey}
                </p>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
