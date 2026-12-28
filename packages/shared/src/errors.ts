import type { ErrorCode } from '@jarvis/types';

const HTTP_STATUS: Record<ErrorCode, number> = {
  validation_error: 400,
  unauthenticated: 401,
  invalid_credentials: 401,
  second_factor_required: 401,
  wrong_code: 401,
  session_revoked: 401,
  forbidden: 403,
  consent_required: 403,
  locked: 423,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  quota_exceeded: 429,
  payload_too_large: 413,
  unsupported_media_type: 415,
  approval_expired: 410,
  integration_not_connected: 409,
  integration_not_configured: 501,
  integration_error: 502,
  ai_not_configured: 503,
  ai_unavailable: 503,
  ai_rate_limited: 503,
  ai_refused: 422,
  ai_invalid_output: 502,
  blocked_url: 403,
  timeout: 504,
  cancelled: 499,
  internal_error: 500,
};

const RETRYABLE: ReadonlySet<ErrorCode> = new Set([
  'ai_unavailable',
  'ai_rate_limited',
  'ai_invalid_output',
  'integration_error',
  'timeout',
]);

export interface AppErrorOptions {
  details?: unknown;
  retryable?: boolean;
  cause?: unknown;
}

/** An error whose message is safe to show to the user. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: unknown;
  readonly retryable: boolean;

  constructor(code: ErrorCode, message: string, options: AppErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'AppError';
    this.code = code;
    this.status = HTTP_STATUS[code];
    this.details = options.details;
    this.retryable = options.retryable ?? RETRYABLE.has(code);
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

/** Wraps anything that was thrown. Unknown errors keep their detail in `cause`, not in the message. */
export function toAppError(error: unknown): AppError {
  if (isAppError(error)) return error;
  if (error instanceof Error && error.name === 'AbortError') {
    return new AppError('cancelled', 'Operazione annullata', { cause: error });
  }
  return new AppError('internal_error', 'Si è verificato un errore interno', { cause: error });
}
