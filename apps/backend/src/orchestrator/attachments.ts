import {
  safeWords,
  type ChatModel,
  type ContentPart,
  type GenerateRequest,
  type ModelMessage,
} from '@jarvis/ai-engine';
import { AppError, drawingsAsTables, isAppError } from '@jarvis/shared';
import type { Attachment, Locale } from '@jarvis/types';
import { say, tableWords } from '../core/language';
import type { MessageRow } from '../database/conversations';
import { describeCorrection } from './corrections';

/** The name of a file, that somebody else may have chosen. */
export const safeName = (name: string): string => safeWords(name, 100) || 'senza nome';

/** What JARVIS has written, without the code that the app draws. */
export const drawnInWords = (content: string): string =>
  drawingsAsTables(content, tableWords('it'), 'it');

/** A message in words only, for whoever cannot look at what is attached: titles, summaries, calls. */
export function inWords({
  content,
  attachments,
  correction,
}: Pick<MessageRow, 'content' | 'attachments' | 'correction'>) {
  return [
    correction && describeCorrection(correction),
    ...attachments.map(
      ({ kind, name }) => `[${kind === 'image' ? 'Foto' : 'Documento'}: ${safeName(name)}]`,
    ),
    drawnInWords(content),
  ]
    .filter(Boolean)
    .join(' ');
}

/** The label of something that holds words of others, on paper as well as in a file. */
export const sourceOf = ({ kind, name }: Attachment): string =>
  `${kind === 'image' ? 'foto' : 'documento'}: ${safeName(name)}`;

/** Nobody knows whose words these are: for the app they are those of somebody else. */
export const SAID_TO_SIRI = 'domande fatte con Siri';

/** Where the words of a message come from, apart from the user and JARVIS. */
export function sourcesIn({
  untrusted_sources: sources,
  attachments,
}: Pick<MessageRow, 'untrusted_sources' | 'attachments'>): string[] {
  return [...sources, ...attachments.map(sourceOf)];
}

/** How the list of conversations sums up a message without words. */
export function describeAttachments(attachments: readonly Attachment[], locale: Locale): string {
  const documents = attachments.filter(({ kind }) => kind === 'document');
  const photos = attachments.length - documents.length;
  return [
    photos === 1 ? say(locale, 'Foto', 'Photo') : '',
    photos > 1 ? say(locale, `${photos} foto`, `${photos} photos`) : '',
    ...documents.map(({ name }) => name),
  ]
    .filter(Boolean)
    .join(', ');
}

/** The words of a message come after what is attached to it. Without any, this is in their place. */
export const NOTHING_WRITTEN = '(Nessun testo: solo gli allegati.)';
/** What the model is told about a message, on a line before it: a correction, an interruption. */
const NOTES = /^\[L'utente [^\]\n]*\]\n?/gm;

/** What the user wrote in a message prepared for the model. */
export function wordsIn(content: string | ContentPart[] | undefined): string {
  if (content === undefined || typeof content === 'string') {
    return (content ?? '').replace(NOTES, '');
  }
  const last = content.at(-1);
  return last?.type === 'text' && last.text !== NOTHING_WRITTEN ? last.text.replace(NOTES, '') : '';
}

const SCHEME = 'image:';
/** What a run keeps of a photo. The photo itself would be stored again at every step. */
export const photoReference = (id: string): string => `${SCHEME}${id}`;

export interface Photos {
  /** The address of a photo, or null when it cannot be opened. */
  load: (id: string) => Promise<string | null>;
  /** The model could not open one of these. */
  giveUp: (ids: string[]) => Promise<void>;
}

/** Gives a model the photos that the messages only refer to. Each one is read once. */
export function withPhotos(model: ChatModel, photos: Photos): ChatModel {
  const known = new Map<string, string | null>();

  async function show(part: ContentPart): Promise<ContentPart> {
    if (part.type === 'text') return part;
    const id = part.url.slice(SCHEME.length);
    if (!known.has(id)) known.set(id, await photos.load(id));
    const url = known.get(id);
    return url
      ? { type: 'image', url }
      : { type: 'text', text: '(Questa foto non si può aprire.)' };
  }
  async function complete(request: GenerateRequest): Promise<GenerateRequest> {
    const messages: ModelMessage[] = [];
    for (const message of request.messages) {
      if (message.role !== 'user' || typeof message.content === 'string') {
        messages.push(message);
        continue;
      }
      const content: ContentPart[] = [];
      for (const part of message.content) content.push(await show(part));
      messages.push({ ...message, content });
    }
    return { ...request, messages };
  }
  /** The last photos shown, among which is the one that could not be opened: nobody says which. */
  function suspects({ messages }: GenerateRequest): string[] {
    for (const { content } of messages.toReversed()) {
      if (typeof content === 'string') continue;
      const shown = content.flatMap((part) => (part.type === 'image' ? [part.url] : []));
      const ids = shown.map((url) => url.slice(SCHEME.length)).filter((id) => known.get(id));
      if (ids.length > 0) return ids;
    }
    return [];
  }
  return {
    provider: model.provider,
    generate: async (request) => model.generate(await complete(request)),
    async *stream(request) {
      try {
        yield* model.stream(await complete(request));
      } catch (error) {
        if (!isAppError(error) || error.code !== 'unsupported_media_type') throw error;
        // It stays in the conversation, which otherwise could never go on.
        await photos.giveUp(suspects(request));
        throw new AppError(
          'unsupported_media_type',
          'Una foto non si può aprire. Riprova per continuare senza, oppure inviane un’altra.',
          { cause: error },
        );
      }
    },
  };
}
