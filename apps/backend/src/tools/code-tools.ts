import { z } from 'zod';
import { say, tool } from './define';

export const codeTools = [
  tool({
    name: 'run_javascript',
    title: { it: 'Esegui JavaScript', en: 'Run JavaScript' },
    description:
      "Esegue JavaScript (ES2023) in un ambiente isolato, senza rete, file né moduli Node, per al massimo 5 secondi. Il risultato è il valore dell'ultima espressione, più quanto scritto con console.log. Usalo per calcoli, trasformazioni di dati e per provare codice.",
    input: z.object({ code: z.string().min(1).max(40_000) }),
    risk: 'read_internal',
    summarize: (_input, locale) =>
      say(locale, 'Eseguo codice in un ambiente isolato', 'Running code in a sandbox'),
    execute: async ({ code }, { services, signal }) => {
      const { ok, value, error, logs } = await services.isolated.runJavaScript(code, signal);
      return { content: { ok, ...(ok ? { result: value } : { error }), logs } };
    },
  }),
];
