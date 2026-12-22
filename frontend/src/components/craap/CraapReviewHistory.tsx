import type { CraapEvaluation, CraapReview } from '../../types/craap';
import {
  CRAAP_ACTION_LABEL,
  formatCraapDate,
  sortReviews,
} from '../../utils/craap';

const ACTION_STYLE: Record<string, { color: string; bg: string; border: string }> = {
  VALIDATED: {
    color: '#34d399',
    bg: 'rgba(16,185,129,0.12)',
    border: 'rgba(16,185,129,0.3)',
  },
  REJECTED: {
    color: '#f87171',
    bg: 'rgba(239,68,68,0.12)',
    border: 'rgba(239,68,68,0.3)',
  },
  CORRECTED: {
    color: '#fbbf24',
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
      style={{ background: '#161b27', border: '1px solid #1e2535' }}
      data-testid="craap-review-history"
    >
      <h2 className="text-sm font-bold text-white mb-0.5">
        Historique des reviews
      </h2>
      <p className="text-[11px] mb-4" style={{ color: '#6b7280' }}>
        Ordre chronologique (date croissante, puis identifiant). Historique
        conservé sans suppression.
      </p>

      {sorted.length === 0 ? (
        <p className="text-xs py-4" style={{ color: '#6b7280' }}>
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
                style={{ background: '#0f1117', border: '1px solid #1e2535' }}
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
                  <span className="text-[11px] ml-auto" style={{ color: '#6b7280' }}>
                    {formatCraapDate(review.createdAt)}
                  </span>
                </div>
                <p className="text-xs" style={{ color: '#d1d5db' }}>
                  {review.comment || 'Aucun commentaire.'}
                </p>
                <p className="text-[10px] mt-1.5" style={{ color: '#6b7280' }}>
                  Évaluation d’origine : {review.craapEvaluationId}
                </p>
                {review.correctedEvaluationId && (
                  <p className="text-[10px] mt-0.5" style={{ color: '#6b7280' }}>
                    Évaluation corrigée : {review.correctedEvaluationId}
                    {corrected ? ` (${corrected.origin})` : ''}
                  </p>
                )}
                <p className="text-[10px] mt-1" style={{ color: '#4b5568' }}>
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
