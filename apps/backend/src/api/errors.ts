import { AppError, isAppError, toAppError } from '@jarvis/shared';
import type { ApiErrorBody, ErrorCode } from '@jarvis/types';
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';

/** Errors raised by Fastify and its plugins while they read a request. */
const FRAMEWORK_ERRORS: Record<string, [ErrorCode, string]> = {
  FST_ERR_CTP_BODY_TOO_LARGE: ['payload_too_large', 'La richiesta è troppo grande'],
  FST_ERR_CTP_INVALID_MEDIA_TYPE: [
    'unsupported_media_type',
    'Formato della richiesta non supportato',
  ],
  FST_REQ_FILE_TOO_LARGE: ['payload_too_large', 'Il file è troppo grande'],
  FST_FILES_LIMIT: ['validation_error', 'Si può inviare un solo file alla volta'],
  FST_INVALID_MULTIPART_CONTENT_TYPE: ['validation_error', 'Serve un file'],
};

export function invalidInput(error: z.ZodError): AppError {
  const issues = error.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
  }));
  const first = issues[0];
  return new AppError(
    'validation_error',
    first ? `${first.path ? `${first.path}: ` : ''}${first.message}` : 'Dati non validi',
    { details: issues.slice(0, 20) },
  );
}

function classify(error: unknown): AppError {
  if (isAppError(error)) return error;
  const { code = '', statusCode = 500 } = error as Partial<FastifyError>;
  const known = FRAMEWORK_ERRORS[code];
  if (known) return new AppError(known[0], known[1], { cause: error });
  if (statusCode >= 400 && statusCode < 500) {
    return new AppError('validation_error', 'Richiesta non valida', { cause: error });
  }
  return toAppError(error);
}

/** What a person may know of an error. The rest goes to the log. */
export function knownError(error: unknown, request: FastifyRequest): AppError {
  const known = classify(error);
  if (known.status >= 500) {
    // Another service that fails or was never configured is not a fault of this one.
    const level = known.code === 'internal_error' ? 'error' : 'warn';
    request.log[level]({ err: known.cause ?? known, code: known.code }, 'request failed');
  }
  return known;
}

/** Turns any error into the body described by the contract. Unknown errors reveal nothing. */
export function sendError(error: unknown, request: FastifyRequest, reply: FastifyReply): void {
  const known = knownError(error, request);
  const { retryAfterSeconds } = (known.details ?? {}) as { retryAfterSeconds?: number };
  if (retryAfterSeconds) reply.header('retry-after', retryAfterSeconds);
  const body: ApiErrorBody = {
    error: {
      code: known.code,
      message: known.message,
      requestId: request.id,
      ...(known.details === undefined ? {} : { details: known.details }),
    },
  };
  void reply.code(known.status).type('application/json').serializer(JSON.stringify).send(body);
}
