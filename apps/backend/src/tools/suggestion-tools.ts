import type { SuggestionAction } from '@jarvis/types';
import { z } from 'zod';
import { say, tool } from './define';

export const suggestionTools = [
  tool({
    name: 'suggestion_list',
    title: { it: 'Leggi i suggerimenti', en: 'Read the suggestions' },
    description:
      "Elenca ciò che hai notato nei dati dell'utente: che cosa continua a non funzionare, i lavori lasciati a metà, le abitudini che potresti sbrigare da solo e gli strumenti che aiuterebbero. Usalo quando ti chiede consigli, che cosa migliorare, che cosa non va o come usarti meglio. Sono proposte: raccontale e aspetta il suo sì.",
    input: z.object({}),
    risk: 'read_internal',
    summarize: (_input, locale) =>
      say(locale, 'Guardo che cosa si può migliorare', 'Looking at what could be improved'),
    execute: async (_input, context) => {
      const { services, userId } = context;
      const user = await services.users.get(userId);
      const noticed = await services.suggestions.notice(user);
      const quoted = noticed.flatMap(({ quotes }) => quotes.map((id) => ({ id })));
      return {
        content: noticed.map(({ suggestion: { kind, title, text, action } }) => ({
          kind,
          title,
          text,
          next: NEXT[action.type](action),
        })),
        source: 'cose create da contenuti esterni',
        untrusted: await services.provenance.anyUntrusted(context, quoted),
      };
    },
  }),
];

/** What can be done about it, and by whom: JARVIS never decides what it is allowed to do. */
const NEXT: Record<SuggestionAction['type'], (action: SuggestionAction) => string> = {
  open: ({ label }) => `L'utente lo fa dalla Home, nei suggerimenti, con «${label}»`,
  ask: () => "Puoi farlo tu, se l'utente è d'accordo",
  rule: ({ label }) =>
    `Lo decide solo l'utente, dalla Home con «${label}» o in Altro > Strumenti e permessi: tu non puoi cambiare i tuoi permessi`,
};
