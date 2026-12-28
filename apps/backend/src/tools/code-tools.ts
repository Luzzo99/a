import { AppError } from '@jarvis/shared';
import { z } from 'zod';
import { say, tool } from './define';

/** As long as the longest document may be: an analysis of a part would give wrong totals. */
const WHOLE_DOCUMENT = 1_000_000;

export const codeTools = [
  tool({
    name: 'run_javascript',
    title: { it: 'Esegui JavaScript', en: 'Run JavaScript' },
    description:
      "Esegue JavaScript (ES2023) in un ambiente isolato, senza rete, file né moduli Node, per al massimo 5 secondi. Il risultato è il valore dell'ultima espressione, più quanto scritto con console.log. Usalo per calcoli, trasformazioni di dati e per provare codice. Con documentIds il codice trova in `documents` i documenti interi, come [{name, text}], e può leggere le righe di una tabella (CSV o foglio di calcolo) con rowsOf(documents[0]) o rowsOf(documents[0], 'nome del foglio'): un oggetto per riga, con i titoli delle colonne come chiavi e i numeri già convertiti. Guarda le prime righe prima di fare i conti.",
    input: z.object({
      code: z.string().min(1).max(40_000),
      documentIds: z
        .array(z.uuid())
        .max(4)
        .default([])
        .describe('Documenti da analizzare per intero, trovati con document_list'),
    }),
    risk: 'read_internal',
    summarize: (_input, locale) =>
      say(locale, 'Eseguo codice in un ambiente isolato', 'Running code in a sandbox'),
    execute: async ({ code, documentIds }, { services, userId, signal }) => {
      const documents = [];
      for (const id of documentIds) {
        const { document, text } = await services.documents.read(userId, id, 0, WHOLE_DOCUMENT);
        if (document.status !== 'ready') {
          throw new AppError('conflict', `Il documento "${document.name}" non è ancora leggibile`);
        }
        documents.push({ name: document.name, text });
      }
      const { ok, value, error, logs } = await services.isolated.runJavaScript(
        code,
        signal,
        documents,
      );
      return {
        content: { ok, ...(ok ? { result: value } : { error }), logs },
        // Somebody else may have written what is in them, and it can end up in the result.
        untrusted: documents.length > 0,
        source: documents.map(({ name }) => `documento: ${name}`).join(', ') || undefined,
      };
    },
  }),
];
