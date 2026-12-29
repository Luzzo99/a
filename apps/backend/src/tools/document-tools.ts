import { safeWords } from '@jarvis/ai-engine';
import { AppError } from '@jarvis/shared';
import { z } from 'zod';
import { say, tool } from './define';

const PAGE_CHARS = 24_000;

export const documentTools = [
  tool({
    name: 'document_list',
    title: { it: 'Elenca i documenti', en: 'List documents' },
    description: "Elenca i documenti caricati dall'utente, dal più recente.",
    input: z.object({ projectId: z.uuid().optional() }),
    risk: 'read_internal',
    summarize: (_input, locale) => say(locale, 'Elenco i documenti', 'Listing documents'),
    execute: async ({ projectId }, { services, userId }) => {
      const { items } = await services.documents.list(userId, { projectId, limit: 100 });
      return {
        content: items.map((document) => ({
          id: document.id,
          name: safeWords(document.name, 100),
          status: document.status,
          uploaded: document.createdAt.slice(0, 10),
        })),
      };
    },
  }),

  tool({
    name: 'document_search',
    title: { it: 'Cerca nei documenti', en: 'Search documents' },
    description:
      "Trova i brani più pertinenti nei documenti dell'utente, per significato e per parole. Per leggere un documento intero usa document_read.",
    input: z.object({
      query: z.string().min(2).max(500),
      documentId: z.uuid().optional().describe('Cerca solo in questo documento'),
      limit: z.number().int().min(1).max(15).default(8),
    }),
    risk: 'read_internal',
    // The user uploads them, but often somebody else wrote them.
    untrustedOutput: true,
    summarize: ({ query }, locale) =>
      say(locale, `Cerco "${query}" nei documenti`, `Searching documents for "${query}"`),
    execute: async ({ query, documentId, limit }, { services, userId }) => {
      const results = await services.documents.search(userId, query, {
        documentId,
        limit,
        snippetChars: 1_300,
      });
      return {
        content: results.map((result) => ({
          documentId: result.documentId,
          document: result.documentName,
          text: result.snippet,
        })),
        source: 'documenti caricati',
      };
    },
  }),

  tool({
    name: 'document_read',
    title: { it: 'Leggi un documento', en: 'Read a document' },
    description:
      "Legge il testo di un documento dell'utente. Se la risposta indica nextOffset, richiama con quell'offset per leggere il seguito.",
    input: z.object({ id: z.uuid(), offset: z.number().int().min(0).max(10_000_000).default(0) }),
    risk: 'read_internal',
    untrustedOutput: true,
    summarize: (_input, locale) => say(locale, 'Leggo un documento', 'Reading a document'),
    execute: async ({ id, offset }, { services, userId }) => {
      const { document, text, nextOffset } = await services.documents.read(
        userId,
        id,
        offset,
        PAGE_CHARS,
      );
      if (document.status !== 'ready') {
        throw new AppError(
          'conflict',
          document.status === 'processing'
            ? 'Il documento è ancora in elaborazione'
            : `Il documento non è leggibile: ${document.error ?? ''}`,
        );
      }
      return {
        content: { name: document.name, text, nextOffset: nextOffset ?? undefined },
        source: `documento: ${document.name}`,
      };
    },
  }),

  tool({
    name: 'document_save',
    title: { it: 'Salva un documento', en: 'Save a document' },
    description:
      "Salva un testo tra i documenti dell'utente, in Markdown. Usalo per risultati che vorrà conservare o rileggere.",
    input: z.object({
      name: z.string().min(1).max(120).describe('Titolo del documento'),
      content: z.string().min(1).max(200_000),
      projectId: z.uuid().optional(),
    }),
    risk: 'write_internal',
    summarize: ({ name }, locale) =>
      say(locale, `Salvare il documento "${name}"`, `Save the document "${name}"`),
    execute: async (input, { services, userId }) => {
      const document = await services.documents.saveText(userId, input);
      return { content: { id: document.id, name: document.name } };
    },
  }),
];
