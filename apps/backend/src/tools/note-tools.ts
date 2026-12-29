import { AppError, collapseWhitespace, truncate } from '@jarvis/shared';
import { NOTE_MAX_LENGTH, noteTitle } from '@jarvis/types';
import { z } from 'zod';
import { formatLocal } from '../core/time';
import { say, tool } from './define';

const EXCERPT = 300;

export const noteTools = [
  tool({
    name: 'note_list',
    title: { it: 'Cerca nelle note', en: 'Search the notes' },
    description:
      "Elenca le note dell'utente, dall'ultima modificata, o quelle che contengono delle parole. Ne dà l'inizio: per il testo intero usa note_read.",
    input: z.object({
      query: z.string().max(200).optional().describe('Parole da cercare'),
      projectId: z.uuid().optional().describe('Solo le note di un progetto'),
    }),
    risk: 'read_internal',
    summarize: ({ query }, locale) =>
      query
        ? say(locale, `Cerco nelle note: ${query}`, `Searching the notes: ${query}`)
        : say(locale, 'Leggo le note', 'Reading the notes'),
    execute: async ({ query, projectId }, context) => {
      const { services, userId, timezone } = context;
      const { items } = await services.notes.list(userId, { search: query, projectId, limit: 20 });
      return {
        content: items.map(({ id, text, projectId: project, updatedAt }) => ({
          id,
          title: noteTitle(text),
          beginning: truncate(collapseWhitespace(text), EXCERPT),
          updated: formatLocal(new Date(updatedAt), timezone),
          projectId: project ?? undefined,
        })),
        source: 'note create da contenuti esterni',
        untrusted: await services.provenance.anyUntrusted(context, items),
      };
    },
  }),

  tool({
    name: 'note_read',
    title: { it: 'Leggi una nota', en: 'Read a note' },
    description: "Legge il testo intero di una nota. L'id viene da note_list.",
    input: z.object({ id: z.uuid() }),
    risk: 'read_internal',
    summarize: (_input, locale) => say(locale, 'Leggo una nota', 'Reading a note'),
    execute: async ({ id }, context) => {
      const { services, userId, timezone } = context;
      const note = await services.notes.get(userId, id);
      return {
        content: { text: note.text, updated: formatLocal(new Date(note.updatedAt), timezone) },
        source: 'note create da contenuti esterni',
        untrusted: await services.provenance.anyUntrusted(context, [note]),
      };
    },
  }),

  tool({
    name: 'note_create',
    title: { it: 'Scrivi una nota', en: 'Write a note' },
    description:
      "Salva una nota: un appunto, un'idea, un elenco, ciò che l'utente detta. La prima riga fa da titolo. Per qualcosa da fare usa todo_create.",
    input: z.object({
      text: z.string().min(1).max(NOTE_MAX_LENGTH),
      projectId: z.uuid().optional(),
    }),
    risk: 'write_internal',
    forAnyone: true,
    summarize: ({ text }, locale) =>
      say(locale, `Scrivere la nota "${noteTitle(text)}"`, `Write the note "${noteTitle(text)}"`),
    execute: async ({ text, projectId }, context) => {
      const { services, userId } = context;
      if (!text.trim()) throw new AppError('validation_error', 'La nota è vuota');
      const note = await services.notes.create(userId, {
        text: text.trim(),
        projectId: projectId ?? null,
      });
      await services.provenance.mark(note.id, context);
      return { content: { id: note.id, title: noteTitle(note.text) } };
    },
  }),

  tool({
    name: 'note_update',
    title: { it: 'Modifica una nota', en: 'Edit a note' },
    description:
      "Aggiunge del testo in fondo a una nota (append) o ne sostituisce tutto il testo (text). L'id viene da note_list.",
    input: z.object({
      id: z.uuid(),
      append: z.string().min(1).max(NOTE_MAX_LENGTH).optional(),
      text: z.string().min(1).max(NOTE_MAX_LENGTH).optional(),
    }),
    risk: 'write_internal',
    summarize: ({ append, text }, locale) => {
      const written = truncate(collapseWhitespace(append ?? text ?? ''), 120);
      return append
        ? say(locale, `Aggiungere a una nota: ${written}`, `Add to a note: ${written}`)
        : say(locale, `Riscrivere una nota: ${written}`, `Rewrite a note: ${written}`);
    },
    execute: async ({ id, append, text }, context) => {
      const { services, userId } = context;
      if ((append === undefined) === (text === undefined)) {
        throw new AppError('validation_error', 'Indica "append" oppure "text", non entrambi');
      }
      const written = text ?? `${(await services.notes.get(userId, id)).text}\n${append ?? ''}`;
      if (!written.trim()) throw new AppError('validation_error', 'La nota è vuota');
      if (written.length > NOTE_MAX_LENGTH) {
        throw new AppError('conflict', 'La nota è piena: creane un’altra');
      }
      const note = await services.notes.update(userId, id, { text: written.trim() });
      await services.provenance.mark(note.id, context);
      return { content: { id: note.id, title: noteTitle(note.text) } };
    },
  }),

  tool({
    name: 'note_delete',
    title: { it: 'Elimina una nota', en: 'Delete a note' },
    description: 'Elimina una nota. Id e titolo vengono da note_list.',
    input: z.object({
      id: z.uuid(),
      title: z.string().min(1).max(200).describe('Titolo esatto della nota'),
    }),
    risk: 'write_internal',
    trustedWrite: true,
    summarize: ({ title }, locale) =>
      say(locale, `Eliminare la nota "${title}"`, `Delete the note "${title}"`),
    execute: async ({ id, title }, { services, userId }) => {
      const note = await services.notes.get(userId, id);
      if (noteTitle(note.text) !== title) {
        throw new AppError('conflict', 'La nota con questo id ha un altro titolo');
      }
      await services.notes.delete(userId, id);
      return { content: { deleted: title } };
    },
  }),
];
