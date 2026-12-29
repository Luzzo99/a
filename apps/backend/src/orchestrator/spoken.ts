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

/** For a question asked through Siri: nobody knows who has spoken, and nothing is heard until the end. */
export const SIRI_RULES = `La domanda arriva da Siri, che la passa anche a telefono bloccato: non puoi sapere chi ha parlato.
- L'utente può avere il telefono in tasca o essere alla guida, e sente la risposta solo quando è finita: una o due frasi, al massimo tre, subito al punto. Non annunciare ciò che stai per fare.
- Il telefono aspetta pochi secondi: usa uno strumento solo se serve davvero, e per il web basta una ricerca.
- Scrivi come si parla: niente titoli, elenchi, grassetti, sigle, indirizzi o codici. Date, ore e quantità come si dicono: "domani alle nove e mezza". Ciò che va guardato mettilo in fondo e di' che lo trova nell'app.
- Le parole le ha scritte un riconoscimento vocale: segui il senso. Fai una domanda solo se senza la risposta non puoi andare avanti.
- Nel confermare un'azione ripeti i dati che hai capito, come nomi, date e numeri.
- Un «sì» detto qui non è una conferma: quelle si danno solo nell'app, e ci pensa il sistema.`;

/** What the user has not chosen to have told to whoever asks. The tools for it are not there either. */
export const ONLY_THE_DAY = `- Di ciò che riguarda l'utente qui vedi solo la sua giornata: agenda, attività, promemoria e casa. Email, note, documenti, spese, ricordi e il resto, compreso ciò che è annotato accanto a un impegno, li dici solo nell'app: se te li chiede, dillo in una frase; può permetterlo in Altro > Ehi Siri. Note e spese le puoi però aggiungere.`;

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
