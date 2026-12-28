import { AppError, isAppError, redactSecrets, truncate } from '@jarvis/shared';

const FILE_PROBLEMS: Record<string, (place: string) => string> = {
  ENOENT: (place) => `Non esiste: ${place}`,
  ENOTDIR: (place) => `Non è una cartella: ${place}`,
  EISDIR: (place) => `È una cartella: ${place}`,
  EACCES: (place) => `L'account che usa JARVIS non ha il permesso su ${place}`,
  EPERM: (place) => `L'account che usa JARVIS non ha il permesso su ${place}`,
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
