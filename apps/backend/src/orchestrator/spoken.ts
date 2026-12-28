import { safeWords } from '@jarvis/ai-engine';
import { plainText } from '@jarvis/shared';

/** For an answer in the chat that will be listened to. The app does not read what is for the eyes. */
export const SPOKEN_RULES = `L'utente ti ha parlato a voce e ascolta la risposta mentre la scrivi.
- Rispondi come in una conversazione: subito il punto, con frasi brevi e naturali, di solito non più di tre. Se c'è molto da dire, di' l'essenziale e chiedi se vuole il resto.
- Scrivi come si parla: niente titoli, elenchi, grassetti, sigle, indirizzi o codici in mezzo al discorso. Date, ore e quantità come si dicono: "domani alle nove e mezza".
- Ciò che va guardato e non ascoltato (una tabella, un grafico, del codice, un confronto di prezzi) mettilo in fondo e di' che è sullo schermo: quella parte non viene letta.
- Le sue parole le ha scritte un riconoscimento vocale: possono mancare la punteggiatura, o esserci parole sbagliate, frasi lasciate a metà e ripensamenti. Segui il senso e tieni l'ultima versione. Chiedi solo se un errore cambierebbe ciò che fai.
- Nel confermare un'azione ripeti i dati che hai capito, come nomi, date e numeri, così può correggerti.
- Prima di usare uno strumento che richiede tempo scrivi poche parole su ciò che stai facendo: le sente mentre aspetta.`;

/** For an answer that is written to be read, but that the app reads aloud too. */
export const READ_ALOUD_RULES = `L'app legge la risposta ad alta voce mentre la scrivi, e l'utente può non guardare lo schermo.
- Comincia con una o due frasi naturali che dicono l'essenziale, come le diresti a voce. Spiegazioni, elenchi e dettagli vengono dopo.
- Tabelle, grafici, codice e confronti di prezzi non vengono letti: di' a parole che cosa mostrano.`;

/** What is remembered of the last words heard. */
const LAST_WORDS = 10;
const LAST_WORDS_CHARS = 120;
/** Enough text to find them in, whatever signs stand between them. */
const LOOK_BACK = 400;

/** Tells the model how far the user had listened when they began to talk over the answer. */
export function describeInterruption(answer: string, heard: number): string {
  const to = Math.min(heard, answer.length);
  const from = Math.max(0, to - LOOK_BACK);
  const words = plainText(answer.slice(from, to).replace(/\p{Surrogate}/gu, '')).split(' ');
  // Cut in the middle, the first one could say something else.
  const last = safeWords(
    (from > 0 ? words.slice(1) : words).slice(-LAST_WORDS).join(' '),
    LAST_WORDS_CHARS,
  );
  return last
    ? `[L'utente ha cominciato a parlare mentre leggevi la tua ultima risposta: l'ha sentita solo fino a «${last}». Se ti chiede di continuare, riprendi da lì.]`
    : "[L'utente ha cominciato a parlare prima di sentire la tua ultima risposta.]";
}
