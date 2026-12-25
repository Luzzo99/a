import { ConnectionError, isAppError } from '@jarvis/shared';
import { i18n, t } from '@/i18n';

/** Its message is written for the user. */
export class UserError extends Error {}

/** What to tell the user about something that went wrong. */
export function describeError(error: unknown): string {
  if (error instanceof UserError) return error.message;
  if (error instanceof ConnectionError) return t('errors.offline');
  const { name } = Object(error) as { name?: unknown };
  if (name === 'NotAllowedError' || name === 'SecurityError') return t('voice.noMicrophone');
  if (name === 'NotFoundError') return t('voice.missingMicrophone');
  if (!isAppError(error)) return t('errors.unknown');
  const { field } = (error.details ?? {}) as { field?: unknown };
  if (field === 'password') return t('errors.weakPassword');
  // The server explains itself in Italian, with more detail than a fixed text.
  return i18n.language === 'it' ? error.message : t(`errors.codes.${error.code}`);
}
