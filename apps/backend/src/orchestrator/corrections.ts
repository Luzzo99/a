import { safeWords } from '@jarvis/ai-engine';
import { plainText } from '@jarvis/shared';
import type { CorrectionReason, Locale } from '@jarvis/types';
import { say } from '../core/language';
import type { StoredCorrection } from '../database/conversations';

/** What each reason means for the model, which reads it before the words of the user. */
const MEANING: Record<CorrectionReason, string> = {
  wrong: 'contiene un errore',
  misunderstood: 'non hai capito la richiesta',
  incomplete: 'è incompleta',
  too_long: 'è troppo lunga',
  tone: 'il tono o la forma non vanno bene',
  other: 'non va bene',
};

const LABELS: Record<CorrectionReason, Record<Locale, string>> = {
  wrong: { it: 'risposta sbagliata', en: 'wrong answer' },
  misunderstood: { it: 'richiesta non capita', en: 'request misunderstood' },
  incomplete: { it: 'risposta incompleta', en: 'incomplete answer' },
  too_long: { it: 'troppo lunga', en: 'too long' },
  tone: { it: 'tono o forma', en: 'tone or form' },
  other: { it: 'risposta da rifare', en: 'answer to redo' },
};

const MAX_BEGINNING = 120;

/** Says which answer it is, for when it is not the last one. */
export const beginningOf = (answer: string): string =>
  safeWords(plainText(answer.slice(0, 2_000)), MAX_BEGINNING);

export function describeCorrection({ reason, about }: StoredCorrection): string {
  const which = about ? `la tua risposta che comincia con «${about}»` : 'la tua ultima risposta';
  return `[L'utente corregge ${which}: ${MEANING[reason]}.]`;
}

/** How the list of conversations sums up a correction without words. */
export const previewOf = ({ reason }: { reason: CorrectionReason }, locale: Locale): string =>
  say(locale, `Correzione: ${LABELS[reason].it}`, `Correction: ${LABELS[reason].en}`);
