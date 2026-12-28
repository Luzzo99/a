import { AppError } from '@jarvis/shared';

export interface Failure {
  /** The word Claude Code uses for what went wrong. */
  reason: string;
  /** The answer of the server of Claude, when there was one. */
  status?: number | null;
  /** What it wrote for a person, in English. */
  said?: string;
  /** When the plan of the person has room again. */
  resetsAt?: Date | null;
}

export const cancelled = () => new AppError('cancelled', 'Operazione annullata');

/** "alle 15:30", or with the day too when it is not today. The clock is that of this computer. */
function describeMoment(moment: Date, now: Date): string {
  const time = new Intl.DateTimeFormat('it-IT', { hour: 'numeric', minute: '2-digit' });
  const day = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric' });
  const at = `alle ${time.format(moment)}`;
  return day.format(moment) === day.format(now) ? at : `${day.format(moment)} ${at}`;
}

/** Why Claude did not answer, for whoever was waiting. */
export function failureOf(failure: Failure, now = new Date()): AppError {
  const { reason, status, said = '', resetsAt } = failure;
  const details = { reason, ...(status ? { status } : {}) };
  if (reason === 'closed') return cancelled();
  if (reason === 'missing') {
    return new AppError(
      'ai_not_configured',
      'Claude Code non è installato sul computer dove gira JARVIS.',
      { details },
    );
  }
  if (reason === 'authentication_failed' || status === 401 || status === 403) {
    return new AppError(
      'ai_not_configured',
      "Sul computer dove gira JARVIS l'accesso a Claude manca o è scaduto: va rifatto da lì, con il tuo account.",
      { details },
    );
  }
  if (reason === 'refusal') {
    return new AppError('ai_refused', 'Claude ha preferito non rispondere a questa richiesta', {
      details,
    });
  }
  if (reason === 'rate_limit' && resetsAt) {
    return new AppError(
      'ai_rate_limited',
      `Hai raggiunto il limite del tuo piano Claude. Riprende ${describeMoment(resetsAt, now)}.`,
      { retryable: false, details },
    );
  }
  if (reason === 'rate_limit' || status === 429) {
    return new AppError(
      'ai_rate_limited',
      'Claude ha ricevuto troppe richieste in poco tempo. Aspetta un minuto e riprova.',
      { details },
    );
  }
  if (reason === 'billing_error') {
    return new AppError('ai_unavailable', 'Il tuo piano Claude non permette di rispondere.', {
      retryable: false,
      details,
    });
  }
  if (/too (?:long|large|many tokens)/i.test(said)) {
    return new AppError(
      'ai_unavailable',
      'La conversazione è diventata troppo lunga: iniziane una nuova.',
      { retryable: false, details },
    );
  }
  return new AppError('ai_unavailable', 'Claude in questo momento non risponde. Riprova.', {
    // What was asked is wrong, and would be the next time too.
    retryable: !(status && status >= 400 && status < 500),
    details,
  });
}
