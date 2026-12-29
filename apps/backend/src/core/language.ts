import { kindOfSite, type AppError, type SiteKind, type TableWords } from '@jarvis/shared';
import type { ErrorCode, Locale } from '@jarvis/types';

/** What the server writes for a person, in their language. */
export function say(locale: Locale, it: string, en: string): string {
  return locale === 'it' ? it : en;
}

/** Somebody JARVIS talks to. */
export interface Listener {
  locale: Locale;
  /** In Italian "Lei" instead of "tu". */
  formal: boolean;
}

/** What JARVIS says to a person, where Italian has two forms of address. */
export function sayTo({ locale, formal }: Listener, tu: string, lei: string, en: string): string {
  return say(locale, formal ? lei : tu, en);
}

/** "lunedì 4 gennaio", from `2027-01-04`. */
export function longDay(day: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === 'it' ? 'it-IT' : 'en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

const SITES: Record<SiteKind, [it: string, en: string]> = {
  official: ['istituzione', 'institution'],
  science: ['università o pubblicazione scientifica', 'university or scientific publication'],
  reference: ['enciclopedia o dizionario', 'encyclopaedia or dictionary'],
  documentation: ['documentazione tecnica', 'technical documentation'],
  news: ['giornale o notiziario', 'news'],
  shop: ['negozio', 'shop'],
  community: ['scritto dagli utenti', 'written by users'],
  other: ['', ''],
};

/** The titles of the tables that charts and prices become where nobody draws them. */
export function tableWords(locale: Locale): TableWords {
  return {
    label: say(locale, 'Voce', 'Item'),
    value: say(locale, 'Valore', 'Value'),
    shop: say(locale, 'Negozio', 'Shop'),
    price: say(locale, 'Prezzo', 'Price'),
    shipping: say(locale, 'Spedizione', 'Shipping'),
    total: say(locale, 'Totale', 'Total'),
    notes: say(locale, 'Note', 'Notes'),
    free: say(locale, 'gratuita', 'free'),
    unknown: say(locale, 'non indicata', 'not stated'),
  };
}

/** What a site is, in a few words. Nothing for one that is not known. */
export function describeSite(url: string, locale: Locale): string {
  return say(locale, ...SITES[kindOfSite(url)]);
}

/** Why something did not work. The errors are written in Italian, where they say more than this. */
export function explain({ code, message }: AppError, locale: Locale): string {
  return say(locale, message, REASONS[code]);
}

const REASONS: Record<ErrorCode, string> = {
  validation_error: 'Something in the request is not valid.',
  unauthenticated: 'Sign in again to continue.',
  invalid_credentials: 'Wrong email or password.',
  second_factor_required: 'The code of your phone is needed too.',
  wrong_code: 'That code is not right, or it is over: type the one of this moment.',
  session_revoked: 'The session was closed.',
  forbidden: 'This is not allowed.',
  consent_required: 'Your consent to the use of artificial intelligence is needed.',
  locked: 'JARVIS is locked: you can unlock him in More > Security.',
  not_found: 'It does not exist any more.',
  conflict: 'This conflicts with the current state.',
  rate_limited: 'Too many requests.',
  quota_exceeded: 'You have reached today’s limit.',
  payload_too_large: 'The file is too large.',
  unsupported_media_type: 'This type of file is not supported.',
  approval_expired: 'The request for approval has expired.',
  integration_not_connected: 'The service is not connected.',
  integration_not_configured: 'The service is not configured on the server.',
  integration_error: 'The connected service did not answer correctly.',
  ai_not_configured:
    'Artificial intelligence is not connected: on the server it must be set up, or signed in again.',
  ai_unavailable: 'Artificial intelligence is unavailable.',
  ai_rate_limited: 'Artificial intelligence is very busy, or the limit of the plan was reached.',
  ai_refused: 'JARVIS cannot do this.',
  ai_invalid_output: 'The answer was not valid.',
  blocked_url: 'This address is blocked for safety.',
  timeout: 'It took too long.',
  cancelled: 'Cancelled.',
  internal_error: 'Something went wrong on the server.',
};
