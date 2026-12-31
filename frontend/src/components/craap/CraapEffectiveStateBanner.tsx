import type { CraapEffectiveEvaluationResult } from '../../types/craap';
import { formatCraapDate } from '../../utils/craap';
import CraapStateBadge from './CraapStateBadge';

/**
 * Affiche l'état effectif A9 : évaluation effective ou absence d'évaluation
 * effective. Ne calcule aucun score global.
 */
export default function CraapEffectiveStateBanner({
  effective,
}: {
  effective: CraapEffectiveEvaluationResult;
}) {
  const { state, latestReview, effectiveEvaluation } = effective;

  let title = 'Aucune review';
  let detail = "Cette évaluation n'a reçu aucune validation, rejet ou correction.";
  let tone = '#C8AAFF';

  if (state === 'VALIDATED') {
    if (effectiveEvaluation) {
      title = 'Évaluation effective';
      detail = `L'évaluation ${effectiveEvaluation.id} est effective (validée par la dernière review).`;
      tone = '#34d399';
    } else {
      title = 'Évaluation effective introuvable';
      detail =
        "La dernière review valide une évaluation absente des données chargées. Aucune évaluation effective ne peut être affichée.";
      tone = '#fbbf24';
    }
  } else if (state === 'REJECTED') {
    title = 'Aucune évaluation effective';
    detail =
      'La dernière review est un rejet : aucune évaluation validée n’est effective pour ce document.';
    tone = '#f87171';
  } else if (state === 'CORRECTED') {
    if (effectiveEvaluation) {
      title = 'Évaluation corrigée effective';
      detail = `L'évaluation corrigée ${effectiveEvaluation.id} est effective (origine : ${effective.originEvaluationId ?? '—'}).`;
      tone = '#fbbf24';
    } else {
      title = 'Évaluation corrigée introuvable';
      detail =
        "La dernière review corrige vers une évaluation absente des données chargées. Aucune évaluation effective ne peut être affichée.";
      tone = '#fbbf24';
    }
  }

  return (
    <div
      className="rounded-2xl p-4 mb-6"
      style={{
        background: 'var(--va-surface)',
        border: '1px solid var(--va-border)',
      }}
      data-testid="craap-effective-banner"
    >
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <span
          className="text-[10px] font-bold uppercase tracking-widest"
          style={{ color: 'var(--va-text-muted)' }}
        >
          État effectif
        </span>
        <CraapStateBadge state={state} large />
      </div>
      <p className="text-sm font-semibold mb-1" style={{ color: tone }}>
        {title}
      </p>
      <p className="text-xs leading-relaxed" style={{ color: 'var(--va-text-secondary)' }}>
        {detail}
      </p>

      <dl className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-3 text-xs">
        <div>
          <dt style={{ color: 'var(--va-text-muted)' }}>Évaluation d’origine</dt>
          <dd style={{ color: 'var(--va-text)' }}>{effective.originEvaluationId ?? '—'}</dd>
        </div>
        <div>
          <dt style={{ color: 'var(--va-text-muted)' }}>Évaluation corrigée</dt>
          <dd style={{ color: 'var(--va-text)' }}>{effective.correctedEvaluationId ?? '—'}</dd>
        </div>
        <div>
          <dt style={{ color: 'var(--va-text-muted)' }}>Dernière review</dt>
          <dd style={{ color: 'var(--va-text)' }}>
            {latestReview
              ? `${latestReview.id} · ${formatCraapDate(latestReview.createdAt)}`
              : '—'}
          </dd>
        </div>
      </dl>
    </div>
  );
}
