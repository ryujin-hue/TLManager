export const JOB_TYPES = ['send_scheduled_message', 'run_broadcast', 'send_recurring_message'] as const;
export type JobType = (typeof JOB_TYPES)[number];

export const BASE_BACKOFF_MS = 30_000;
export const MAX_BACKOFF_MS = 3_600_000;

/** Exponential backoff for attempt N (1-based): base * 2^(N-1), capped. */
export function computeBackoffMs(attempt: number, baseMs = BASE_BACKOFF_MS, maxMs = MAX_BACKOFF_MS): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  const exponent = Math.min(safeAttempt - 1, 30);
  return Math.min(maxMs, baseMs * 2 ** exponent);
}

export interface RetryDelayParams {
  /** Number of attempts already made (including the one that just failed). */
  attempt: number;
  retryAfterSeconds?: number | null;
  baseMs?: number;
  maxMs?: number;
}

/**
 * Delay before the next attempt. Telegram's retry_after guidance is honoured first.
 */
export function computeRetryDelayMs(params: RetryDelayParams): number {
  const baseMs = params.baseMs ?? BASE_BACKOFF_MS;
  const maxMs = params.maxMs ?? MAX_BACKOFF_MS;
  if (typeof params.retryAfterSeconds === 'number' && params.retryAfterSeconds > 0) {
    return Math.min(maxMs, Math.ceil(params.retryAfterSeconds * 1000) + 500);
  }
  return computeBackoffMs(params.attempt, baseMs, maxMs);
}

export interface FailureDecision {
  retry: boolean;
  delayMs: number;
}

export interface ClassifiedError {
  retryable: boolean;
  retryAfterSeconds: number | null;
}

/** Decide whether a failed job attempt should be retried and after how long. */
export function decideJobRetry(error: ClassifiedError, attempt: number, maxAttempts: number): FailureDecision {
  const retry = error.retryable && attempt < maxAttempts;
  return {
    retry,
    delayMs: retry ? computeRetryDelayMs({ attempt, retryAfterSeconds: error.retryAfterSeconds }) : 0,
  };
}
