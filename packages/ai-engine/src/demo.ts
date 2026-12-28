import { estimateTokens, sleep, truncate } from '@jarvis/shared';
import type {
  ChatModel,
  EmbeddingModel,
  GenerateRequest,
  GenerateResult,
  ModelEvent,
  ModelMessage,
  Usage,
} from './model';

const NOTICE =
  'Modalità demo: sul server non è configurata una chiave OpenAI, quindi questa non è una risposta generata da un modello.';

function textOf(message: ModelMessage | undefined): string {
  if (!message) return '';
  if (typeof message.content === 'string') return message.content;
  return message.content.map((part) => (part.type === 'text' ? part.text : '[immagine]')).join(' ');
}

/** The words of the user: they come after what is attached to them. */
function wordsOf(message: ModelMessage | undefined): string {
  const last = typeof message?.content === 'string' ? undefined : message?.content.at(-1);
  return last?.type === 'text' ? last.text : textOf(message);
}

const hasPhotos = (message: ModelMessage | undefined) =>
  typeof message?.content === 'object' && message.content.some((part) => part.type === 'image');

const MAX_WRITING_MS = 1_500;

/**
 * Deterministic stand-in used without an API key and in end-to-end tests. It exercises the whole
 * pipeline (streaming, tools, approvals, plans) and always says that it is not a real model.
 *
 * `/usa <strumento> {json}` makes it request a tool call.
 */
export class DemoChatModel implements ChatModel {
  readonly provider = 'demo';

  /** `delayMs` is the pause between words, as when somebody is writing. */
  constructor(private readonly options: { delayMs?: number } = {}) {}

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    const text = request.output ? this.structured(request) : null;
    if (text !== null) return this.result(request, text, []);

    const last = request.messages.at(-1);
    if (last?.role === 'tool') {
      const results = request.messages
        .slice(request.messages.findLastIndex((message) => message.role === 'assistant') + 1)
        .map((message) =>
          message.role === 'tool' ? `${message.toolName}: ${message.content}` : '',
        );
      return this.result(
        request,
        `${NOTICE}\n\nRisultato degli strumenti:\n${results.join('\n')}`,
        [],
      );
    }

    const prompt = wordsOf(last);
    const command = /^\/usa\s+([\w-]+)\s*(\{[\s\S]*\})?\s*$/.exec(prompt.trim());
    if (command && request.toolChoice !== 'none') {
      const name = command[1] as string;
      if (request.tools?.some((tool) => tool.name === name)) {
        return this.result(request, '', [
          { id: `demo_${request.messages.length}`, name, arguments: command[2] ?? '{}' },
        ]);
      }
      return this.result(request, `${NOTICE}\n\nLo strumento "${name}" non è disponibile qui.`, []);
    }
    const photos = hasPhotos(last)
      ? ' insieme a delle foto, che senza un modello non posso guardare'
      : '';
    return this.result(request, `${NOTICE}\n\nHo ricevuto: «${prompt.trim()}»${photos}`, []);
  }

  async *stream(request: GenerateRequest): AsyncGenerator<ModelEvent> {
    const result = await this.generate(request);
    const words = result.text.match(/\S+\s*|\s+/g) ?? [];
    const pause = Math.min(this.options.delayMs ?? 0, MAX_WRITING_MS / words.length);
    for (const text of words) {
      if (pause) await sleep(pause, request.signal);
      yield { type: 'text_delta', text };
    }
    yield { type: 'completed', result };
  }

  private structured(request: GenerateRequest): string {
    const prompt = textOf(request.messages[0]);
    switch (request.output?.name) {
      case 'plan':
        return JSON.stringify({
          steps: [
            {
              key: 'analisi',
              title: "Analizza l'obiettivo",
              agentId: 'planning',
              instructions: "Elenca ciò che serve per raggiungere l'obiettivo.",
              dependsOn: [],
              successCriteria: "L'elenco è presente.",
            },
            {
              key: 'sintesi',
              title: 'Prepara il risultato',
              agentId: 'personal',
              instructions: "Usa l'analisi per preparare il risultato.",
              dependsOn: ['analisi'],
              successCriteria: 'Il risultato è presente.',
            },
          ],
        });
      case 'verification':
        return JSON.stringify({ passed: true, issues: [] });
      case 'memory_operations': {
        const operations = [
          ...prompt.matchAll(/^utente: .*?(?:ricorda che|ricordati che)\s+(.+)$/gim),
        ].map((match) => ({
          action: 'add',
          targetId: null,
          kind: 'fact',
          content: (match[1] as string).trim(),
          importance: 0.7,
        }));
        return JSON.stringify({ operations: operations.slice(0, 5) });
      }
      case 'conversation_title': {
        // What is attached to a message comes before its words, in brackets.
        const first = /^utente: (?:\[[^\]]*\] )*(.+)$/im.exec(prompt)?.[1] ?? 'Conversazione';
        return JSON.stringify({ title: truncate(first.trim(), 50) });
      }
      default:
        return '{}';
    }
  }

  private result(
    request: GenerateRequest,
    text: string,
    toolCalls: GenerateResult['toolCalls'],
  ): GenerateResult {
    const input = request.messages.map(textOf).join('');
    return {
      text,
      toolCalls,
      finish: toolCalls.length > 0 ? 'tool_calls' : 'stop',
      usage: {
        inputTokens: estimateTokens(request.system + input),
        cachedInputTokens: 0,
        outputTokens: estimateTokens(text),
      },
      model: 'demo',
    };
  }
}

function hashWord(word: string): number {
  let hash = 2166136261;
  for (let index = 0; index < word.length; index += 1) {
    hash ^= word.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * Lexical embeddings: texts sharing words are close to each other. Good enough to try semantic
 * search without an API key, not a replacement for a real embedding model.
 */
export class HashEmbeddingModel implements EmbeddingModel {
  readonly id: string;

  constructor(readonly dimensions = 1536) {
    this.id = `hash:${dimensions}`;
  }

  async embed(texts: string[]): Promise<{ vectors: number[][]; usage: Usage }> {
    const vectors = texts.map((text) => {
      const vector = new Array<number>(this.dimensions).fill(0);
      const words = text
        .toLowerCase()
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .match(/[a-z0-9]{3,}/g);
      for (const word of words ?? []) {
        // Four-letter prefixes make inflected forms ("riunione", "riunioni") overlap.
        for (const feature of [word, `p:${word.slice(0, 4)}`]) {
          const hash = hashWord(feature);
          const index = hash % this.dimensions;
          vector[index] = (vector[index] as number) + (hash & 0x80000000 ? -1 : 1);
        }
      }
      const norm = Math.hypot(...vector);
      if (norm === 0) {
        vector[0] = 1;
        return vector;
      }
      return vector.map((value) => value / norm);
    });
    return { vectors, usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 } };
  }
}
