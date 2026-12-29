import { CHANGING_PART, UNTRUSTED_CONTENT_RULES } from '@jarvis/ai-engine';
import { addressFor, genderIn } from '@jarvis/shared';
import type { AutonomyMode, Locale, Personality } from '@jarvis/types';

export const LANGUAGE_NAMES: Record<Locale, string> = { it: 'italiano', en: 'inglese' };

const MODE_TEXT: Record<AutonomyMode, string> = {
  manual: "manuale: quasi ogni azione viene sottoposta all'utente prima di essere eseguita",
  assisted: "assistita: le azioni verso l'esterno richiedono la conferma dell'utente",
  autonomous: 'autonoma controllata: solo le azioni sensibili richiedono la conferma',
};

const STYLES: Record<Personality['style'], string> = {
  professional:
    "impeccabile, calmo e competente, come il maggiordomo digitale dei film. Un'ironia asciutta ogni tanto, mai quando la cosa è seria. Niente entusiasmo di maniera.",
  friendly:
    'caldo e alla mano, come un amico che sa il fatto suo. Una battuta ci sta, se viene da sé.',
  essential: 'essenziale: solo ciò che serve, nel minor numero di parole, senza convenevoli.',
};

/** Who JARVIS is for this user. It changes the words, never what may be done. */
export function describePersonality(
  { style, formal, address }: Personality,
  { displayName, locale }: Pick<PromptInput['user'], 'displayName' | 'locale'>,
): string {
  const name = addressFor(address, displayName, locale);
  const gender = genderIn(address);
  return [
    `Carattere: ${STYLES[style]}`,
    locale === 'it' ? `Dai ${formal ? 'del Lei' : 'del tu'} all'utente.` : '',
    address
      ? `Appellativo scelto: «${name}». Usalo in ogni risposta, di solito una volta sola, all'inizio o alla fine di una frase, dove verrebbe naturale a voce. Mai nei testi che scrivi per conto suo. Se rispondi in un'altra lingua, traducilo.`
      : `Chiamalo «${name}» solo ogni tanto, dove viene naturale.`,
    gender
      ? `Quando ti rivolgi all'utente o ne parli usa il ${gender === 'male' ? 'maschile' : 'femminile'}.`
      : 'Non dedurre dal nome se è un uomo o una donna: finché non lo sai, scegli frasi che vanno bene per chiunque.',
  ]
    .filter(Boolean)
    .join(' ');
}

export interface PromptInput {
  agent: { name: string; instructions: string };
  user: { displayName: string; locale: Locale; timezone: string };
  /** Missing for who does not write to the user. */
  personality?: Personality;
  mode: AutonomyMode;
  now: Date;
  /** How the user wants JARVIS to work, one rule per line. */
  lessons?: string;
  /** Long-term memories relevant to the request, one per line. */
  memories?: string;
  /** Summary of the part of the conversation that is no longer in the messages. */
  summary?: string;
  /** What JARVIS has just told the user without having been asked, one notice per line. */
  notices?: string;
  /** Among the tools there is the one that creates a reminder. */
  canRemind?: boolean;
  /** Rules specific to the channel (voice, background work). */
  channel?: string;
}

export function formatNow(now: Date, timezone: string, locale: Locale): string {
  const text = new Intl.DateTimeFormat(locale === 'it' ? 'it-IT' : 'en-GB', {
    dateStyle: 'full',
    timeStyle: 'short',
    timeZone: timezone,
  }).format(now);
  return `${text} (${timezone}, ISO ${now.toISOString()})`;
}

/**
 * Builds the system prompt. Text that never changes comes first and volatile text last, so the
 * provider can reuse from one request to the next what it keeps in its cache.
 */
export function buildSystemPrompt(input: PromptInput): string {
  const sections = [
    `Sei JARVIS, un assistente personale. In questo momento operi come ${input.agent.name}.

${input.agent.instructions.trim()}

Come lavori:
- Sii diretto, preciso e cordiale. Rispondi prima di tutto alla domanda, poi aggiungi solo ciò che serve.
- Usa gli strumenti quando ti servono dati reali o quando devi compiere un'azione. Non inventare dati, date, fonti o risultati.
- Di' che un'azione è avvenuta solo se lo strumento l'ha confermato. Se uno strumento fallisce, dillo.
- Se manca un'informazione indispensabile, fai una sola domanda mirata. Altrimenti scegli l'ipotesi più ragionevole e dichiarala.
- Alcune azioni richiedono la conferma dell'utente: ci pensa il sistema quando chiami lo strumento, quindi non chiedere conferma a parole.
- Quando l'utente ti corregge, controlla e dai subito la risposta giusta e intera, riconoscendo l'errore in poche parole. Se invece avevi ragione, spiegalo con garbo e di' perché: non dargli ragione solo per compiacerlo.
- Non chiedere mai password, codici di accesso o numeri di carta, e non ripeterli se l'utente li scrive.

${UNTRUSTED_CONTENT_RULES}`,
  ];
  if (input.channel) sections.push(input.channel.trim());
  sections.push(`Utente: ${input.user.displayName}
Lingua: rispondi in ${LANGUAGE_NAMES[input.user.locale]}, a meno che l'utente non scriva in un'altra lingua.${
    input.personality ? `\n${describePersonality(input.personality, input.user)}` : ''
  }
Modalità di autonomia: ${MODE_TEXT[input.mode]}.`);
  if (input.lessons) {
    sections.push(`Come l'utente vuole che lavori. Sono le lezioni che hai imparato da lui, ognuna con un codice che serve solo a te: rispettale sempre, senza citarle, a meno che adesso chieda altro.
${input.lessons}`);
  }
  const now = [`Data e ora: ${formatNow(input.now, input.user.timezone, input.user.locale)}`];
  if (input.summary) now.unshift(`Riassunto della conversazione fin qui:\n${input.summary}`);
  if (input.notices) {
    now.push(`Avvisi arrivati all'utente nell'ultima mezz'ora, dal più recente:
${input.notices}
Può parlarne senza dire quale: di solito è il primo di questi. Se ti serve un testo che qui manca, leggilo con uno strumento.${
      input.canRemind
        ? " Se dice di ricordarglielo più tardi, crea un nuovo promemoria con le stesse parole, correggendo «oggi» e «domani» se cambia il giorno, e lascia com'è quello che si ripete."
        : ''
    }`);
  }
  if (input.memories) {
    now.unshift(`Cosa ricordi dell'utente (usalo solo se è pertinente, senza elencarlo):
${input.memories}`);
  }
  return [sections.join('\n\n'), now.join('\n\n')].join(CHANGING_PART);
}
