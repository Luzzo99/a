import { AppError, collapseWhitespace, truncate } from '@jarvis/shared';
import { MEMORY_MAX_LENGTH, MemoryKindSchema } from '@jarvis/types';
import { z } from 'zod';
import { say, tool } from './define';
import type { ToolServices } from './services';

async function assertMemoryEnabled(services: ToolServices, userId: string): Promise<void> {
  if ((await services.users.settings(userId)).memoryEnabled) return;
  throw new AppError(
    'forbidden',
    "L'utente ha disattivato la memoria: può riattivarla in Altro > Dati e privacy",
  );
}

export const memoryTools = [
  tool({
    name: 'memory_search',
    title: { it: 'Cerca nei ricordi', en: 'Search memories' },
    description:
      "Cerca nei ricordi permanenti dell'utente: preferenze, fatti personali, progetti. Usalo quando la richiesta dipende da qualcosa che l'utente potrebbe aver detto in passato e che non è già nel contesto.",
    input: z.object({
      query: z.string().min(2).max(300).describe('Che cosa cercare, in linguaggio naturale'),
      limit: z.number().int().min(1).max(20).default(8),
    }),
    risk: 'read_internal',
    summarize: ({ query }, locale) =>
      say(locale, `Cerco "${query}" nei ricordi`, `Searching memories for "${query}"`),
    execute: async ({ query, limit }, { services, userId }) => {
      await assertMemoryEnabled(services, userId);
      const found = await services.memory.recall(userId, query, { limit });
      return {
        content: found.map(({ memory }) => ({
          id: memory.id,
          kind: memory.kind,
          content: memory.content,
          corrections: memory.corrections || undefined,
          savedOn: memory.createdAt.toISOString().slice(0, 10),
        })),
      };
    },
  }),

  tool({
    name: 'memory_list',
    title: { it: 'Elenca i ricordi', en: 'List memories' },
    description:
      "Elenca i ricordi permanenti dell'utente, dal più recente. Usalo per riordinarli o per dire che cosa ricordi; per trovare qualcosa di preciso usa memory_search. Se la risposta indica nextCursor, richiama con quel valore per avere i successivi.",
    input: z.object({
      kind: MemoryKindSchema.optional().describe('Solo quelli di questo tipo'),
      cursor: z.string().max(200).optional(),
    }),
    risk: 'read_internal',
    summarize: (_input, locale) => say(locale, 'Elenco i ricordi', 'Listing memories'),
    execute: async ({ kind, cursor }, { services, userId }) => {
      await assertMemoryEnabled(services, userId);
      const { items, nextCursor } = await services.memoryStore.list(userId, {
        kinds: kind && [kind],
        cursor,
        limit: 100,
      });
      return {
        content: {
          memories: items.map((memory) => ({
            id: memory.id,
            kind: memory.kind,
            content: memory.content,
            pinned: memory.pinned || undefined,
            corrections: memory.corrections || undefined,
            savedOn: memory.createdAt.slice(0, 10),
          })),
          nextCursor: nextCursor ?? undefined,
        },
      };
    },
  }),

  tool({
    name: 'memory_save',
    title: { it: 'Salva un ricordo', en: 'Save a memory' },
    description:
      "Salva un'informazione duratura sull'utente quando chiede di ricordarla, oppure una lezione su come vuole che tu lavori quando ti corregge. Una frase autonoma, con date assolute: in terza persona, o una regola se è una lezione. Mai password, codici o numeri di carta.",
    input: z.object({
      content: z.string().min(3).max(MEMORY_MAX_LENGTH),
      kind: MemoryKindSchema.describe(
        'fact: fatto; preference: gusto o abitudine; lesson: come devi lavorare tu, per esempio "Quando propone una ricetta, usa i grammi"; project: progetto in corso; episode: evento con una data',
      ),
      importance: z.number().min(0).max(1).default(0.7),
      repeats: z
        .string()
        .regex(/^[0-9a-f]{8}$/)
        .optional()
        .describe('Solo per una lezione che ne ripete o precisa una che hai già: il suo codice'),
    }),
    risk: 'write_internal',
    trustedWrite: true,
    summarize: ({ content, kind }, locale) =>
      kind === 'lesson'
        ? say(locale, `Imparare: ${content}`, `Learn: ${content}`)
        : say(locale, `Ricordare: ${content}`, `Remember: ${content}`),
    execute: async (input, { services, userId, conversationId }) => {
      await assertMemoryEnabled(services, userId);
      const { memory, created } = await services.memory.remember(
        {
          userId,
          kind: input.kind,
          content: input.content,
          importance: input.importance,
          pinned: false,
          projectId: null,
          source: 'agent',
          conversationId,
        },
        input.repeats,
      );
      return { content: { id: memory.id, saved: memory.content, updatedExisting: !created } };
    },
  }),

  tool({
    name: 'memory_update',
    title: { it: 'Correggi un ricordo', en: 'Correct a memory' },
    description:
      "Corregge o completa un ricordo che esiste già, quando l'utente dice che qualcosa è cambiato o era sbagliato. Trova prima l'id con memory_search o memory_list. Il nuovo testo sostituisce tutto il precedente.",
    input: z.object({
      id: z.uuid(),
      content: z
        .string()
        .min(3)
        .max(MEMORY_MAX_LENGTH)
        .describe('Il ricordo come deve diventare, in una frase autonoma in terza persona'),
      kind: MemoryKindSchema.optional(),
    }),
    risk: 'write_internal',
    trustedWrite: true,
    summarize: ({ content }, locale) =>
      say(locale, `Correggere un ricordo in: ${content}`, `Change a memory to: ${content}`),
    execute: async ({ id, ...patch }, { services, userId }) => {
      await assertMemoryEnabled(services, userId);
      const before = await services.memoryStore.get(userId, id);
      const after = before && (await services.memory.revise(userId, id, patch));
      if (!after) throw new AppError('not_found', 'Nessun ricordo ha questo id');
      return { content: { id, before: before.content, now: after.content } };
    },
  }),

  tool({
    name: 'memory_delete',
    title: { it: 'Elimina un ricordo', en: 'Delete a memory' },
    description:
      "Elimina per sempre un ricordo quando l'utente chiede di dimenticarlo. Trova prima id e testo con memory_search.",
    input: z.object({
      id: z.uuid(),
      content: z.string().min(1).max(MEMORY_MAX_LENGTH).describe('Testo esatto del ricordo'),
    }),
    risk: 'sensitive',
    summarize: ({ content }, locale) =>
      say(locale, `Eliminare per sempre il ricordo: ${content}`, `Permanently delete: ${content}`),
    execute: async ({ id, content }, { services, userId }) => {
      const memory = await services.memoryStore.get(userId, id);
      // The user approved the text they were shown, so it must be the one that gets deleted.
      if (!memory || memory.content !== collapseWhitespace(content)) {
        throw new AppError('not_found', 'Nessun ricordo ha questo id e questo testo');
      }
      await services.memoryStore.delete(userId, id);
      return { content: { deleted: memory.content } };
    },
  }),

  tool({
    name: 'conversation_search',
    title: { it: 'Cerca nelle conversazioni', en: 'Search conversations' },
    description:
      "Cerca parole nelle altre conversazioni dell'utente con JARVIS. Usalo quando fa riferimento a qualcosa di cui avete già parlato.",
    input: z.object({
      query: z.string().min(2).max(200).describe('Parole da cercare'),
      limit: z.number().int().min(1).max(20).default(8),
    }),
    risk: 'read_internal',
    summarize: ({ query }, locale) =>
      say(locale, `Cerco "${query}" nelle conversazioni`, `Searching conversations for "${query}"`),
    execute: async ({ query, limit }, { services, userId, conversationId }) => {
      const { results, tainted } = await services.conversations.search(
        userId,
        query,
        limit,
        conversationId,
      );
      return {
        content: results.map((result) => ({
          conversation: result.conversationTitle,
          date: result.createdAt.slice(0, 10),
          from: result.role === 'user' ? 'utente' : 'jarvis',
          text: truncate(result.snippet, 500),
        })),
        source: 'conversazioni precedenti',
        untrusted: tainted,
      };
    },
  }),
];
