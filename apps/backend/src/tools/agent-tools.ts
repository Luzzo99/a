import { extractUrls, truncate } from '@jarvis/shared';
import { z } from 'zod';
import { BUILTIN_AGENTS } from '../agents/builtin';
import { describeDoubts } from '../orchestrator/doubts';
import { say, tool } from './define';

/** Reading some pages and thinking about them takes minutes. */
const TIMEOUT_MS = 6 * 60_000;
const nameOf = (id: string) => BUILTIN_AGENTS.find((agent) => agent.id === id)?.name;

export const agentTools = [
  tool({
    name: 'agent_ask',
    title: { it: 'Chiedi a uno specialista', en: 'Ask a specialist' },
    description:
      "Affida a uno degli agenti specializzati una parte del lavoro che richiede di cercare, leggere, confrontare o calcolare, e ne restituisce il risultato. Per parti che non dipendono l'una dall'altra chiama questo strumento più volte nella stessa risposta: lavorano insieme. Lo specialista non vede la conversazione e non può agire né farti domande. Non usarlo per ciò che ottieni da solo con una o due chiamate.",
    input: z.object({
      agentId: z.string().min(1).max(80).describe("Id dell'agente, tra quelli che puoi consultare"),
      task: z
        .string()
        .min(10)
        .max(4_000)
        .describe(
          'Che cosa deve scoprire o preparare e in che forma lo vuoi, con tutto ciò che gli serve sapere',
        ),
    }),
    // Whoever is asked may search the web.
    risk: 'read_external',
    once: true,
    kind: 'delegate',
    assignee: ({ agentId }) => agentId,
    // What was read before could make the agent put private data in an address.
    urls: ({ task }) => extractUrls(task),
    timeoutMs: TIMEOUT_MS,
    summarize: ({ agentId, task }, locale) =>
      say(
        locale,
        `Chiedo a ${nameOf(agentId) ?? 'un altro agente'}: ${truncate(task, 300)}`,
        `Asking ${nameOf(agentId) ?? 'another agent'}: ${truncate(task, 300)}`,
      ),
    execute: async (input, context) => {
      const { agent, answer, sources, citations } = await context.services.consultations.ask(
        input,
        context,
      );
      const doubts = describeDoubts(citations);
      return {
        content: doubts ? `${answer}\n\nControllo del sistema: ${doubts}` : answer,
        source: `risposta di ${agent}`,
        sources,
        citations,
      };
    },
  }),
];
