import { AppError, estimateTokens, isAppError, truncate } from '@jarvis/shared';
import { z } from 'zod';
import { fitContext } from '../context';
import {
  CHANGING_PART,
  type ChatModel,
  type FinishReason,
  type GenerateRequest,
  type GenerateResult,
  type ImagePart,
  type ModelEvent,
  type ModelMessage,
  type ToolCall,
  type ToolSpec,
  type Usage,
} from '../model';

/** A question for Claude, whoever carries it: a page of claude.ai, or Claude Code. */
export interface ClaudeCall {
  /** Who Claude is here and what it can use: the same from one question to the next, if possible. */
  instructions: string;
  /** What is true only now, such as the time and what comes to mind about the person. */
  context: string;
  turns: { role: 'user' | 'assistant'; content: string }[];
  /** They go with the last turn. The conversation calls them by their place in this list. */
  photos: { type: string; data: Uint8Array<ArrayBuffer> }[];
  /** The mark of what the system writes among the texts. */
  marker: string;
  /** `chosen` is the model that the person uses in Claude, wherever it is possible to ask for it. */
  tier: 'chosen' | 'default' | 'quick';
  effort: 'low' | 'medium' | 'high';
  webSearch: boolean;
  /** It goes on with a conversation that may still be open, where only the last turns are new. */
  after?: { session: string; fresh: number };
  /** An answer with these words in it will be followed by another question. */
  goesOnWith?: string;
}
export interface ClaudeAnswer {
  text: string;
  /** The answer was longer than allowed and has been cut. */
  truncated: boolean;
  /** Pages found on the web. */
  sources: { url: string; title: string }[];
  /** The conversation that stays open, for the next question. */
  session?: string;
  usage?: Usage;
  model?: string;
}

export interface AskOptions {
  signal?: AbortSignal | undefined;
  /** Receives everything written so far, again and again while the answer grows. */
  onText?: (text: string) => void;
}
export type AskClaude = (call: ClaudeCall, options?: AskOptions) => Promise<ClaudeAnswer>;

type Turn = ClaudeCall['turns'][number];
type Photo = ClaudeCall['photos'][number];

/** Of a text in Italian, with some room to spare. */
const BYTES_PER_TOKEN = 4;
/** What Claude reads of a photo, which it always gets at about the same size. */
const PHOTO_TOKENS = 1_600;
/** Small results in a fixed form. For everything else the quick model is not good enough. */
const QUICK_OUTPUTS: ReadonlySet<string> = new Set(['conversation_title', 'memory_operations']);

const encoder = new TextEncoder();
const bytesOf = (text: string) => encoder.encode(text).length;

/** A text written by others cannot contain it, and pretend to be a request or its result. */
export function newMarker(): string {
  return [...crypto.getRandomValues(new Uint8Array(6))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

const block = (kind: 'call' | 'result', marker: string, name: string, content: string) =>
  `<${kind}-${marker} name="${name}">\n${content}\n</${kind}-${marker}>`;

function describeTools(tools: readonly ToolSpec[], marker: string): string {
  const list = tools.map(({ name, description, parameters }) =>
    JSON.stringify({ name, description, parameters }),
  );
  return `Strumenti: per usarne uno scrivi un blocco come questo, che il sistema esegue al posto tuo.

${block('call', marker, 'nome_dello_strumento', '{"argomento": "valore"}')}

- Dentro il blocco va soltanto un oggetto JSON valido con gli argomenti, conforme allo schema dello strumento.
- Se servono più azioni che non dipendono l'una dall'altra, scrivi più blocchi di seguito.
- Prima dei blocchi puoi scrivere al massimo una frase breve. Dopo l'ultimo blocco fermati: i risultati arrivano nel messaggio successivo, in blocchi result-${marker}, nello stesso ordine delle richieste.
- Non scrivere mai tu un risultato, e non dire che un'azione è avvenuta prima di averne letto il risultato.
- L'utente non vede i blocchi: non nominarli e non spiegarli.
- Hai solo gli strumenti di questo elenco, uno per riga con nome, descrizione e schema degli argomenti:

${list.join('\n')}`;
}

function instructionsFor(request: GenerateRequest, marker: string): string {
  const { system, tools = [], toolChoice, output, messages } = request;
  const parts = [system];
  if (tools.length > 0 && toolChoice !== 'none') parts.push(describeTools(tools, marker));
  else if (messages.some((message) => message.role === 'tool')) {
    parts.push(
      `I blocchi call-${marker} e result-${marker} sono azioni già fatte e i loro risultati. Ora non puoi chiederne altre: rispondi con ciò che hai.`,
    );
  }
  if (messages.some((message) => photosIn(message).length > 0)) {
    parts.push(
      `Le foto della conversazione sono tutte insieme all'ultimo messaggio: dove leggi foto-${marker} 1 si intende la prima, foto-${marker} 2 la seconda, e così via. L'utente non vede questi segni: non nominarli.`,
    );
  }
  if (output) {
    parts.push(
      `Rispondi soltanto con un oggetto JSON valido conforme a questo schema, senza altro testo prima o dopo:\n${JSON.stringify(output.schema)}`,
    );
  }
  return parts.join('\n\n');
}

const photosIn = ({ content }: ModelMessage): ImagePart[] =>
  typeof content === 'string' ? [] : content.filter((part) => part.type === 'image');

/** The bytes of a photo, from the address that holds it whole. */
function photoOf({ url }: ImagePart): Photo {
  const start = url.indexOf(',');
  const type = url.slice('data:'.length, url.indexOf(';'));
  return { type, data: Uint8Array.from(atob(url.slice(start + 1)), (char) => char.charCodeAt(0)) };
}

/** `photoNumber` is the place that the first photo of the message has among those of the call. */
function turnOf(message: ModelMessage, marker: string, photoNumber: number): Turn {
  switch (message.role) {
    case 'user': {
      const { content } = message;
      if (typeof content === 'string') return { role: 'user', content };
      let number = photoNumber;
      const parts = content.map((part) =>
        part.type === 'text' ? part.text : `foto-${marker} ${number++}`,
      );
      return { role: 'user', content: parts.join('\n') };
    }
    case 'tool':
      return {
        role: 'user',
        content: block('result', marker, message.toolName, message.content),
      };
    case 'assistant':
      return {
        role: 'assistant',
        content: [
          message.content,
          ...(message.toolCalls ?? []).map((call) =>
            block('call', marker, call.name, call.arguments || '{}'),
          ),
        ]
          .filter(Boolean)
          .join('\n\n'),
      };
  }
}

/**
 * The messages as a conversation, within the space there is: the old results of the tools leave first,
 * then the oldest turns. `whole` says that nothing had to leave.
 */
function conversation(
  all: readonly ModelMessage[],
  marker: string,
  room: number,
): Pick<ClaudeCall, 'turns' | 'photos'> & { whole: boolean } {
  let left = room;
  const messages = fitContext(all, left / BYTES_PER_TOKEN);
  const kept: ModelMessage[] = [];
  for (const message of [...messages].reverse()) {
    const size = bytesOf(turnOf(message, marker, 1).content);
    if (kept.length > 0 && size > left) break;
    kept.unshift(message);
    left -= size;
  }
  const photos: Photo[] = [];
  const turns = kept
    .map((message) => {
      const turn = turnOf(message, marker, photos.length + 1);
      photos.push(...photosIn(message).map(photoOf));
      return turn;
    })
    .filter((turn) => turn.content.trim());
  if (turns.at(-1)?.role !== 'user') turns.push({ role: 'user', content: 'Continua.' });
  // Only a message too long by itself is shortened. A letter takes up to three bytes.
  const [first] = turns;
  if (first && left < 0) {
    first.content = truncate(first.content, (bytesOf(first.content) + left) / 3);
  }
  return {
    turns,
    photos,
    whole: left >= 0 && all.every((message, index) => message === kept[index]),
  };
}

const StateSchema = z.object({ session: z.string(), marker: z.string() });

/** The conversation left open by the last answer, and how many messages have come after it. */
function openedBy(messages: readonly ModelMessage[]) {
  const index = messages.findLastIndex(({ role }) => role === 'assistant');
  const last = messages[index];
  if (last?.role !== 'assistant' || last.providerState?.provider !== PROVIDER) return null;
  const { data } = StateSchema.safeParse(last.providerState.items[0]);
  const fresh = messages.length - index - 1;
  return data && fresh > 0 ? { ...data, fresh } : null;
}

/** What can already be shown: nothing from the point where a call begins, or may be beginning. */
function visible(text: string, marker: string): string {
  const opening = `<call-${marker}`;
  const start = text.indexOf(opening);
  if (start >= 0) return text.slice(0, start).trim();
  let hidden = Math.min(opening.length - 1, text.length);
  while (hidden > 0 && !opening.startsWith(text.slice(-hidden))) hidden -= 1;
  return text.slice(0, text.length - hidden).trim();
}

const withoutFence = (text: string) =>
  text
    .trim()
    .replace(/^```(?:json)?\s*/, '')
    .replace(/\s*```$/, '');

function callsIn(text: string, marker: string, truncated: boolean): ToolCall[] {
  const pattern = new RegExp(
    `<call-${marker}\\s+name="([^"]*)"\\s*>([\\s\\S]*?)(</call-${marker}>|$)`,
    'g',
  );
  return [...text.matchAll(pattern)]
    .filter(([, , , closing]) => closing || !truncated)
    .map(([, name = '', content = '']) => ({
      id: `call_${crypto.randomUUID()}`,
      name,
      arguments: withoutFence(content),
    }));
}

/** The JSON of an answer that should be nothing else, but may have words around it. */
function jsonIn(text: string): string {
  const plain = withoutFence(text);
  if (/^[{[]/.test(plain)) return plain;
  const start = plain.search(/[{[]/);
  const end = Math.max(plain.lastIndexOf('}'), plain.lastIndexOf(']'));
  return start >= 0 && end > start ? plain.slice(start, end + 1) : plain;
}

const PROVIDER = 'claude';

export interface ClaudeOptions {
  /** How much a question can hold, in all. */
  maxBytes: number;
  /** Where the marks come from. Without it every question has its own. */
  marker?: () => string;
}

/**
 * Claude reached through something that takes a conversation and gives back a text: tools and results
 * travel inside it, between marks that nobody else can write.
 */
export class ClaudeChatModel implements ChatModel {
  readonly provider = PROVIDER;

  constructor(
    private readonly ask: AskClaude,
    private readonly options: ClaudeOptions,
  ) {}

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    for await (const event of this.stream(request)) {
      if (event.type === 'completed') return event.result;
    }
    throw new AppError('ai_unavailable', 'La risposta di Claude si è interrotta');
  }

  async *stream(request: GenerateRequest): AsyncGenerator<ModelEvent> {
    const { maxBytes, marker: nextMarker = newMarker } = this.options;
    const opened = openedBy(request.messages);
    const marker = opened?.marker ?? nextMarker();
    const [system = '', ...changing] = request.system.split(CHANGING_PART);
    const instructions = instructionsFor({ ...request, system }, marker);
    const context = changing.join(CHANGING_PART);
    const { turns, photos, whole } = conversation(
      request.messages,
      marker,
      maxBytes - bytesOf(instructions) - bytesOf(context),
    );
    const offersTools = Boolean(request.tools?.length) && request.toolChoice !== 'none';
    let answer: ClaudeAnswer | undefined;
    const texts = new ReadableStream<string>({
      start: async (controller) => {
        answer = await this.ask(
          {
            instructions,
            context,
            turns,
            photos,
            marker,
            tier: QUICK_OUTPUTS.has(request.output?.name ?? '') ? 'quick' : 'chosen',
            effort: request.effort ?? 'low',
            webSearch: false,
            ...(opened && whole ? { after: { session: opened.session, fresh: opened.fresh } } : {}),
            ...(offersTools ? { goesOnWith: `<call-${marker}` } : {}),
          },
          { signal: request.signal, onText: (text) => controller.enqueue(text) },
        );
        controller.enqueue(answer.text);
        controller.close();
      },
    }).getReader();

    let shown = '';
    const result = (text: string, toolCalls: ToolCall[], finish: FinishReason): ModelEvent => ({
      type: 'completed',
      result: {
        text,
        toolCalls,
        finish,
        usage: answer?.usage ?? {
          inputTokens: [instructions, context, ...turns.map(({ content }) => content)].reduce(
            (sum, part) => sum + estimateTokens(part),
            photos.length * PHOTO_TOKENS,
          ),
          cachedInputTokens: 0,
          outputTokens: estimateTokens(answer?.text ?? ''),
        },
        model: answer?.model ?? PROVIDER,
        ...(answer?.session && toolCalls.length > 0
          ? {
              providerState: { provider: PROVIDER, items: [{ session: answer.session, marker }] },
            }
          : {}),
      },
    });
    try {
      for (;;) {
        const { done, value } = await texts.read();
        if (done) break;
        if (request.output) continue;
        const text = visible(value, marker);
        // An answer that broke half-way has begun again from the first word.
        if (!text.startsWith(shown) && !shown.startsWith(text)) {
          yield { type: 'withdrawn' };
          shown = '';
        }
        if (text.length <= shown.length) continue;
        yield { type: 'text_delta', text: text.slice(shown.length) };
        shown = text;
      }
    } catch (error) {
      if (!isAppError(error) || error.code !== 'ai_refused') throw error;
      if (shown) yield { type: 'withdrawn' };
      yield result('', [], 'refusal');
      return;
    }
    const { text, truncated } = answer as ClaudeAnswer;
    if (request.output) {
      yield result(jsonIn(text), [], truncated ? 'length' : 'stop');
      return;
    }
    const said = visible(text, marker);
    if (said !== shown) {
      yield { type: 'withdrawn' };
      if (said) yield { type: 'text_delta', text: said };
    }
    const calls = offersTools ? callsIn(text, marker, truncated) : [];
    const finish = truncated ? 'length' : 'stop';
    yield result(said, calls, calls.length > 0 ? 'tool_calls' : finish);
  }
}
