import { AppError, isAppError } from '@jarvis/shared';
import OpenAI from 'openai';

/** `invalid_image_format`, `image_parse_error`, `image_content_policy_violation`… */
export const isAboutImages = (code: unknown) => typeof code === 'string' && code.includes('image');

export function unreadableImage(options?: { cause: unknown }): AppError {
  return new AppError(
    'unsupported_media_type',
    'Il servizio AI non riesce ad aprire una delle foto',
    options,
  );
}

/** Translates provider errors into application errors. The SDK has already retried transient ones. */
export function mapOpenAiError(error: unknown): AppError {
  if (isAppError(error)) return error;
  const options = { cause: error };
  if (error instanceof OpenAI.APIUserAbortError) {
    return new AppError('cancelled', 'Operazione annullata', options);
  }
  if (error instanceof OpenAI.APIConnectionTimeoutError) {
    return new AppError('timeout', 'Il servizio AI non ha risposto in tempo', options);
  }
  if (
    error instanceof OpenAI.AuthenticationError ||
    error instanceof OpenAI.PermissionDeniedError
  ) {
    return new AppError(
      'ai_not_configured',
      'La chiave del servizio AI non è valida o non ha accesso al modello configurato',
      options,
    );
  }
  if (error instanceof OpenAI.RateLimitError) {
    if (error.code === 'insufficient_quota') {
      return new AppError('ai_unavailable', 'Il credito del servizio AI è esaurito', {
        ...options,
        retryable: false,
      });
    }
    return new AppError(
      'ai_rate_limited',
      'Il servizio AI è sovraccarico, riprova tra poco',
      options,
    );
  }
  if (error instanceof OpenAI.NotFoundError) {
    return new AppError(
      'ai_not_configured',
      'Il modello AI configurato non è disponibile',
      options,
    );
  }
  if (error instanceof OpenAI.BadRequestError) {
    if (error.code === 'context_length_exceeded') {
      return new AppError('ai_invalid_output', 'La conversazione è troppo lunga per il modello', {
        ...options,
        retryable: false,
      });
    }
    if (isAboutImages(error.code)) return unreadableImage(options);
    return new AppError('internal_error', 'Il servizio AI ha rifiutato la richiesta', options);
  }
  if (error instanceof OpenAI.APIError) {
    return new AppError('ai_unavailable', 'Il servizio AI non è disponibile al momento', options);
  }
  return new AppError('ai_unavailable', 'Errore di comunicazione con il servizio AI', options);
}
