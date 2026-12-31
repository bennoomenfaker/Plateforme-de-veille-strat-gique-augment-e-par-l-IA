import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  CraapCorrectionDraft,
  CraapDimensionName,
  CraapEvaluation,
  CraapReview,
  CraapReviewActionValue,
  CraapStatusValue,
} from '../../types/craap';
import {
  CRAAP_DIMENSION_META,
  CRAAP_DIMENSION_ORDER,
  CRAAP_STATUS_LABEL,
  draftFromEvaluation,
  reviewBlockedReason,
  validateCommentForAction,
  validateCorrectionDraft,
  type ReviewFormError,
} from '../../utils/craap';
import { craapService, describeCraapError } from '../../services/craapService';
import { CraapPermissionDenied } from './CraapStates';

const INPUT_STYLE: React.CSSProperties = {
  background: 'var(--va-surface-sunken)',
  color: 'var(--va-text)',
  border: '1px solid var(--va-border)',
};

function DimensionEditor({
  name,
  value,
  onChange,
}: {
  name: CraapDimensionName;
  value: { status: CraapStatusValue; score: number | null; rationale: string };
  onChange: (next: { status: CraapStatusValue; score: number | null; rationale: string }) => void;
}) {
  return (
    <div
      className="rounded-xl p-3"
      style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}
      data-testid={`craap-correction-dimension-${name}`}
    >
      <p className="text-xs font-semibold text-white mb-2">
        {CRAAP_DIMENSION_META[name].label}
      </p>
      <div className="grid grid-cols-2 gap-2 mb-2">
        <label className="text-[11px]" style={{ color: 'var(--va-text-secondary)' }}>
          Statut
          <select
            value={value.status}
            onChange={(event) => {
              const status = event.target.value as CraapStatusValue;
              onChange({
                ...value,
                status,
                score: status === 'KNOWN' ? value.score : null,
              });
            }}
            className="block w-full mt-1 text-xs px-2 py-1.5 rounded-lg outline-none"
            style={INPUT_STYLE}
          >
            {(['KNOWN', 'UNKNOWN', 'NOT_APPLICABLE'] as CraapStatusValue[]).map((s) => (
              <option key={s} value={s}>
                {CRAAP_STATUS_LABEL[s]} ({s})
              </option>
            ))}
          </select>
        </label>
        <label className="text-[11px]" style={{ color: 'var(--va-text-secondary)' }}>
          Score
          <select
            value={value.score === null ? '' : String(value.score)}
            disabled={value.status !== 'KNOWN'}
            onChange={(event) => {
              const raw = event.target.value;
              onChange({ ...value, score: raw === '' ? null : Number(raw) });
            }}
            className="block w-full mt-1 text-xs px-2 py-1.5 rounded-lg outline-none disabled:opacity-50"
            style={INPUT_STYLE}
          >
            <option value="">—</option>
            {[0, 1, 2].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="text-[11px]" style={{ color: 'var(--va-text-secondary)' }}>
        Justification
        <textarea
          value={value.rationale}
          onChange={(event) => onChange({ ...value, rationale: event.target.value })}
          rows={2}
          className="block w-full mt-1 text-xs px-2 py-1.5 rounded-lg outline-none resize-y"
          style={INPUT_STYLE}
        />
      </label>
    </div>
  );
}

/**
 * Formulaire d'action humaine (valider / rejeter / corriger), branché sur
 * l'API réelle. Aucune réussite n'est simulée : le message affiché provient de
 * la réponse du backend ou de son erreur HTTP (400 / 403 / 404 / 409).
 * `canReview` est calculé par la page à partir des données projet/JWT
 * authentifiées, en miroir exact de `CraapService.assertReviewPermission`
 * (backend) : propriétaire du projet OU rôle org PROPRIETAIRE/MANAGER.
 * Le contrôle frontend est UX uniquement ; le backend reste source de vérité.
 */
export default function CraapReviewForm({
  evaluation,
  reviews,
  evaluations,
  role,
  canReview,
  projectId,
  processedItemId,
}: {
  evaluation: CraapEvaluation;
  reviews: readonly CraapReview[];
  evaluations: readonly CraapEvaluation[];
  role: string | null | undefined;
  canReview: boolean;
  projectId: string;
  processedItemId: string;
}) {
  const [action, setAction] = useState<CraapReviewActionValue | null>(null);
  const [comment, setComment] = useState('');
  const [draft, setDraft] = useState<CraapCorrectionDraft>(() =>
    draftFromEvaluation(evaluation),
  );
  const [errors, setErrors] = useState<ReviewFormError[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: (input: {
      action: CraapReviewActionValue;
      comment: string;
      draft?: CraapCorrectionDraft;
    }) =>
      craapService.submitReview({
        projectId,
        processedItemId,
        craapEvaluationId: evaluation.id,
        action: input.action,
        comment: input.comment,
        draft: input.draft,
      }),
    onSuccess: async (result) => {
      setNotice(
        result.created
          ? `Review enregistrée (${result.review.action}, id ${result.review.id}).` +
              (result.correctedEvaluationId
                ? ` Évaluation corrigée : ${result.correctedEvaluationId}.`
                : '')
          : `Review déjà enregistrée (id ${result.review.id}) : aucune nouvelle écriture.`,
      );
      setErrors([]);
      await queryClient.invalidateQueries({
        queryKey: ['craap-evaluation-detail', projectId],
      });
      await queryClient.invalidateQueries({ queryKey: ['craap-evaluations', projectId] });
    },
    onError: (error) => {
      const info = describeCraapError(error);
      setErrors([{ field: 'api', message: info.message }]);
      setNotice(null);
    },
  });

  const reset = () => {
    setAction(null);
    setComment('');
    setDraft(draftFromEvaluation(evaluation));
    setErrors([]);
    setNotice(null);
    mutation.reset();
  };

  const blocked = reviewBlockedReason(evaluation.id, reviews, evaluations);

  if (!canReview) {
    return <CraapPermissionDenied role={role} />;
  }

  if (blocked) {
    return (
      <div
        className="rounded-xl px-4 py-3 text-xs"
        style={{
          background: 'rgba(251,191,36,0.08)',
          border: '1px solid rgba(251,191,36,0.25)',
          color: 'var(--va-warning)',
        }}
        data-testid="craap-review-blocked"
      >
        {blocked}
      </div>
    );
  }

  const submit = () => {
    const found: ReviewFormError[] = [];
    if (!action) return;
    const commentError = validateCommentForAction(action, comment);
    if (commentError) found.push(commentError);
    if (action === 'CORRECTED') {
      found.push(...validateCorrectionDraft(draft));
      // C4 : une Relevance KNOWN exige une qualification réelle.
      if (draft.relevance.status === 'KNOWN' && !draft.qualificationId) {
        found.push({
          field: 'qualificationId',
          message:
            'Relevance est « Connu » : une qualification du document est obligatoire. Qualifiez le document avant de corriger.',
        });
      }
    }
    setErrors(found);
    if (found.length > 0) {
      setNotice(null);
      return;
    }
    setNotice(null);
    mutation.mutate({ action, comment, draft: action === 'CORRECTED' ? draft : undefined });
  };

  return (
    <section
      className="rounded-2xl p-4"
      style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}
      data-testid="craap-review-form"
    >
      <h2 className="text-sm font-bold text-white mb-0.5">Actions humaines</h2>
      <p className="text-[11px] mb-3" style={{ color: 'var(--va-text-muted)' }}>
        Évaluation ciblée : {evaluation.id} ({evaluation.origin}). Rôles
        autorisés : PROPRIETAIRE, MANAGER.
      </p>
      <p
        className="text-[11px] mb-3 px-3 py-2 rounded-lg"
        style={{
          background: 'rgba(165,119,255,0.08)',
          border: '1px solid rgba(165,119,255,0.2)',
          color: 'var(--va-accent-text)',
        }}
        data-testid="craap-qualification-notice"
      >
        Qualification utilisée :{' '}
        {draft.qualificationId ?? 'aucune'}. Les évaluations sont append-only :
        une correction crée une nouvelle évaluation, aucune donnée historique
        n’est modifiée.
      </p>

      {!action ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setAction('VALIDATED')}
            className="text-sm font-semibold px-5 py-2.5 rounded-xl min-w-32"
            style={{
              background: 'rgba(16,185,129,0.15)',
              color: 'var(--va-success)',
              border: '1px solid rgba(16,185,129,0.3)',
            }}
            data-testid="craap-action-validate"
          >
            Valider
          </button>
          <button
            type="button"
            onClick={() => setAction('REJECTED')}
            className="text-sm font-semibold px-5 py-2.5 rounded-xl min-w-32"
            style={{
              background: 'rgba(239,68,68,0.12)',
              color: 'var(--va-danger)',
              border: '1px solid rgba(239,68,68,0.3)',
            }}
            data-testid="craap-action-reject"
          >
            Rejeter
          </button>
          <button
            type="button"
            onClick={() => {
              setDraft(draftFromEvaluation(evaluation));
              setAction('CORRECTED');
            }}
            className="text-sm font-semibold px-5 py-2.5 rounded-xl min-w-32"
            style={{
              background: 'rgba(251,191,36,0.12)',
              color: 'var(--va-warning)',
              border: '1px solid rgba(251,191,36,0.3)',
            }}
            data-testid="craap-action-correct"
          >
            Corriger
          </button>
        </div>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <p className="text-xs font-semibold text-white mb-2">
            {action === 'VALIDATED'
              ? 'Valider cette évaluation'
              : action === 'REJECTED'
                ? 'Rejeter cette évaluation'
                : 'Corriger cette évaluation'}
          </p>

          {action === 'CORRECTED' && (
            <>
              <p className="text-[11px] mb-2" style={{ color: 'var(--va-text-secondary)' }}>
                La correction crée une nouvelle évaluation HUMAN_CORRECTION.
                Après correction, la validation devra cibler cette nouvelle
                évaluation ; l’évaluation d’origine ne pourra plus recevoir de
                review.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 mb-3">
                {CRAAP_DIMENSION_ORDER.map((name) => (
                  <DimensionEditor
                    key={name}
                    name={name}
                    value={draft[name]}
                    onChange={(next) =>
                      setDraft((prev) => ({ ...prev, [name]: next }))
                    }
                  />
                ))}
              </div>
            </>
          )}

          <label className="text-[11px] block mb-3" style={{ color: 'var(--va-text-secondary)' }}>
            Commentaire {action === 'REJECTED' ? '(obligatoire)' : '(facultatif)'}
            <textarea
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              rows={2}
              className="block w-full mt-1 text-xs px-2 py-1.5 rounded-lg outline-none resize-y"
              style={INPUT_STYLE}
              data-testid="craap-review-comment"
            />
          </label>

          {errors.length > 0 && (
            <ul
              className="mb-3 space-y-1 text-[11px]"
              style={{ color: 'var(--va-danger)' }}
              data-testid="craap-form-errors"
            >
              {errors.map((e) => (
                <li key={e.field}>• {e.message}</li>
              ))}
            </ul>
          )}

          {notice && (
            <p
              className="mb-3 text-[11px] px-3 py-2 rounded-lg"
              style={{
                background: 'rgba(16,185,129,0.1)',
                border: '1px solid rgba(16,185,129,0.3)',
                color: 'var(--va-success)',
              }}
              data-testid="craap-form-notice"
            >
              {notice}
            </p>
          )}

          {mutation.isPending && (
            <p className="mb-3 text-[11px]" style={{ color: 'var(--va-accent-text)' }}>
              Enregistrement en cours…
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={mutation.isPending}
              className="text-xs font-semibold px-3 py-2 rounded-xl disabled:opacity-60"
              style={{
                background: 'var(--gradient-soft)',
                color: 'white',
              }}
              data-testid="craap-form-submit"
            >
              Enregistrer la review
            </button>
            <button
              type="button"
              onClick={reset}
              className="text-sm font-semibold px-5 py-2.5 rounded-xl min-w-32"
              style={{
                background: 'var(--va-surface-sunken)',
                color: 'var(--va-text-secondary)',
                border: '1px solid var(--va-border)',
              }}
            >
              Annuler
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
