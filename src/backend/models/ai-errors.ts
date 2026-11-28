import { CookinError } from '../infrastructure/http-error';

/**
 * Typed AI failures. Each code tells the client what kind of recovery is safe,
 * so a retry never silently starts a second billed provider call.
 */
export type AiErrorCode =
  | 'AI_ACCESS_DISABLED'
  | 'AI_RATE_LIMITED'
  | 'AI_ALLOWANCE_EXHAUSTED'
  | 'AI_REQUEST_IN_PROGRESS'
  | 'AI_REQUEST_CONFLICT'
  | 'AI_CONTEXT_TOO_LARGE'
  | 'AI_UNAVAILABLE'
  | 'AI_OUTPUT_INVALID';

/**
 * - `retry_same_request`: nothing was sent to the provider; the same request may be resent.
 * - `retry_after`: wait until `retryAt`, then send again.
 * - `wait`: another response is still running.
 * - `start_new_request`: a provider call may already have happened; only an explicit new send continues.
 * - `fix_input`: change the selection or message first.
 */
export type AiRetry = 'retry_same_request' | 'retry_after' | 'wait' | 'start_new_request' | 'fix_input';

const statusFor: Record<AiErrorCode, number> = {
  AI_ACCESS_DISABLED: 403,
  AI_RATE_LIMITED: 429,
  AI_ALLOWANCE_EXHAUSTED: 429,
  AI_REQUEST_IN_PROGRESS: 409,
  AI_REQUEST_CONFLICT: 409,
  AI_CONTEXT_TOO_LARGE: 413,
  AI_UNAVAILABLE: 503,
  AI_OUTPUT_INVALID: 502,
};

export class AiError extends CookinError {
  constructor(
    public code: AiErrorCode,
    message: string,
    public retry: AiRetry,
    public retryAt?: string,
  ) {
    super(message, statusFor[code]);
  }
}
