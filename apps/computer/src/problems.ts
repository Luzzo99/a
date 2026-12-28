import { AppError, isAppError, redactSecrets, truncate } from '@jarvis/shared';
import { WINDOWS } from './places';

function notAllowed(place: string): string {
  const problem = `L'account che usa JARVIS non ha il permesso su ${place}`;
  // On Windows what is moved keeps the permissions of the place it comes from.
  return WINDOWS
    ? `${problem}. Se viene da un'altra cartella, chi amministra il computer deve autorizzare di nuovo quella in cui sta ora`
    : problem;
}

const FILE_PROBLEMS: Record<string, (place: string) => string> = {
  ENOENT: (place) => `Non esiste: ${place}`,
  ENOTDIR: (place) => `Non è una cartella: ${place}`,
  EISDIR: (place) => `È una cartella: ${place}`,
  EACCES: notAllowed,
  EPERM: notAllowed,
  EBUSY: (place) => `È in uso da un altro programma: ${place}`,
  ENOTEMPTY: (place) => `La cartella non è vuota: ${place}`,
  ENOSPC: () => 'Sul disco non c’è più spazio',
  ENAMETOOLONG: () => 'Il percorso è troppo lungo',
};

/** What went wrong, said to JARVIS and to the person. */
export function explain(error: unknown): string {
  if (isAppError(error)) return error.message;
  const { code, path: place, message } = error as NodeJS.ErrnoException;
  const known = code ? FILE_PROBLEMS[code] : undefined;
  if (known) return known(place ?? 'il percorso');
  return truncate(redactSecrets(`Problema sul computer: ${message}`), 500);
}

export const refused = (message: string) => new AppError('forbidden', message);
export const invalid = (message: string) => new AppError('validation_error', message);
