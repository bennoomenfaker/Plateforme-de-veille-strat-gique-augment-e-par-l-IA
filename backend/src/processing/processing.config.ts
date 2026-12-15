/**
 * Configuration du cycle automatique de traitement (Lot 1).
 *
 * Toutes les valeurs sont lues à l'appel (pas à la construction) pour rester
 * surchargeables en test via `process.env`, sans redémarrer le service.
 */

const DEFAULT_MAX_RETRY_ATTEMPTS = 3;
const DEFAULT_JOB_STALE_MINUTES = 15;
const DEFAULT_CATCHUP_MAX_AGE_DAYS = 30;

function readPositiveInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** Nombre maximal de tentatives pour un `ProcessedItem` en échec. */
export function getMaxRetryAttempts(): number {
  return readPositiveInt('PROCESSING_MAX_RETRY_ATTEMPTS', DEFAULT_MAX_RETRY_ATTEMPTS);
}

/** Fenêtre pendant laquelle un `ProcessingJob RUNNING` est considéré actif. */
export function getJobStaleMinutes(): number {
  return readPositiveInt('PROCESSING_JOB_STALE_MINUTES', DEFAULT_JOB_STALE_MINUTES);
}

/** Âge maximal (en jours) des `RawItem` repris par le rattrapage automatique. */
export function getCatchUpMaxAgeDays(): number {
  return readPositiveInt(
    'PROCESSING_CATCHUP_MAX_AGE_DAYS',
    DEFAULT_CATCHUP_MAX_AGE_DAYS,
  );
}

export type ProcessingOutcome = 'DONE' | 'PARTIAL' | 'FAILED';

/**
 * Calcule l'état réel d'un lot sans modifier l'enum `ProcessingStatus`
 * (qui ne contient pas `PARTIAL`).
 */
export function computeProcessingOutcome(
  total: number,
  processed: number,
  skipped: number,
  failed: number,
): ProcessingOutcome {
  if (failed === 0) return 'DONE';
  if (processed === 0 && skipped === 0) return 'FAILED';
  return 'PARTIAL';
}

export interface ProcessingRetryState {
  attempts: number;
  max_attempts: number;
  exhausted: boolean;
  last_error: string;
  last_attempt_at: string;
}

/** Lit le compteur de tentatives stocké dans `ProcessedItem.metadata`. */
export function getRetryState(metadata: unknown): ProcessingRetryState | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const raw = (metadata as Record<string, unknown>).processing_retry;
  if (!raw || typeof raw !== 'object') return null;
  const state = raw as Record<string, unknown>;
  if (typeof state.attempts !== 'number') return null;
  return {
    attempts: state.attempts,
    max_attempts:
      typeof state.max_attempts === 'number'
        ? state.max_attempts
        : getMaxRetryAttempts(),
    exhausted: state.exhausted === true,
    last_error: typeof state.last_error === 'string' ? state.last_error : '',
    last_attempt_at:
      typeof state.last_attempt_at === 'string' ? state.last_attempt_at : '',
  };
}

/** Nombre de tentatives échouées déjà enregistrées (0 pour un ancien FAILED). */
export function getRetryAttempts(metadata: unknown): number {
  return getRetryState(metadata)?.attempts ?? 0;
}
