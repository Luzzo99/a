import { AppError } from '@jarvis/shared';
import OpenAI, { toFile } from 'openai';
import type {
  EmbeddingModel,
  RealtimeProvider,
  RealtimeSessionInput,
  SpeechProvider,
  Usage,
  WebSearchProvider,
  WebSearchResult,
} from '../model';
import { mapOpenAiError } from './errors';

export function createOpenAiClient(options: { apiKey: string; baseUrl?: string }): OpenAI {
  return new OpenAI({
    apiKey: options.apiKey,
    ...(options.baseUrl ? { baseURL: options.baseUrl } : {}),
    maxRetries: 2,
    timeout: 120_000,
  });
}

const EMBEDDING_BATCH = 96;

export class OpenAiEmbeddingModel implements EmbeddingModel {
  readonly id: string;

  constructor(
    private readonly client: OpenAI,
    private readonly model: string,
    readonly dimensions: number,
  ) {
    this.id = `openai:${model}:${dimensions}`;
  }

  async embed(
    texts: string[],
    signal?: AbortSignal,
  ): Promise<{ vectors: number[][]; usage: Usage }> {
    const vectors: number[][] = [];
    let inputTokens = 0;
    try {
      for (let start = 0; start < texts.length; start += EMBEDDING_BATCH) {
        const response = await this.client.embeddings.create(
          {
            model: this.model,
            input: texts.slice(start, start + EMBEDDING_BATCH),
            dimensions: this.dimensions,
          },
          { signal },
        );
        for (const item of response.data) vectors[start + item.index] = item.embedding;
        inputTokens += response.usage.total_tokens;
      }
    } catch (error) {
      throw mapOpenAiError(error);
    }
    return { vectors, usage: { inputTokens, cachedInputTokens: 0, outputTokens: 0 } };
  }
}

/** What a recording is made of is recognised from the end of its name, not from its type. */
const EXTENSIONS: Record<string, string> = {
  'audio/m4a': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/mp4': 'm4a',
  'video/mp4': 'mp4',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/webm': 'webm',
  'video/webm': 'webm',
};
function recordingName(mimeType: string, fileName: string): string {
  const extension = EXTENSIONS[mimeType.replace(/;.*/s, '').trim().toLowerCase()];
  return extension ? `voce.${extension}` : fileName;
}

export class OpenAiSpeech implements SpeechProvider {
  constructor(
    private readonly client: OpenAI,
    private readonly models: { transcription: string; speech: string },
  ) {}

  async transcribe(input: Parameters<SpeechProvider['transcribe']>[0]): Promise<string> {
    try {
      const name = recordingName(input.mimeType, input.fileName);
      const file = await toFile(input.audio, name, { type: input.mimeType });
      const result = await this.client.audio.transcriptions.create(
        {
          file,
          model: this.models.transcription,
          response_format: 'json',
          ...(input.language ? { language: input.language } : {}),
        },
        { signal: input.signal },
      );
      return result.text.trim();
    } catch (error) {
      if (error instanceof OpenAI.BadRequestError) {
        throw new AppError('validation_error', "L'audio non è leggibile o è vuoto", {
          cause: error,
        });
      }
      throw mapOpenAiError(error);
    }
  }

  async synthesize(
    input: Parameters<SpeechProvider['synthesize']>[0],
  ): Promise<{ audio: Uint8Array; mimeType: string }> {
    try {
      const response = await this.client.audio.speech.create(
        {
          model: this.models.speech,
          voice: input.voice,
          input: input.text,
          response_format: 'mp3',
          ...(input.speed ? { speed: input.speed } : {}),
        },
        { signal: input.signal },
      );
      return { audio: new Uint8Array(await response.arrayBuffer()), mimeType: 'audio/mpeg' };
    } catch (error) {
      throw mapOpenAiError(error);
    }
  }
}

/**
 * Live calls over WebRTC. Instructions and tools are fixed in a short-lived secret, which is the
 * only credential used to open the call.
 */
export class OpenAiRealtime implements RealtimeProvider {
  constructor(
    private readonly client: OpenAI,
    private readonly models: { realtime: string; transcription: string },
  ) {}

  async createSession(input: RealtimeSessionInput) {
    try {
      const secret = await this.client.realtime.clientSecrets.create(
        {
          expires_after: { anchor: 'created_at', seconds: input.secretTtlSeconds },
          session: {
            type: 'realtime',
            model: this.models.realtime,
            instructions: input.instructions,
            output_modalities: ['audio'],
            audio: {
              input: {
                noise_reduction: { type: 'near_field' },
                transcription: { model: this.models.transcription, language: input.language },
                turn_detection: {
                  type: 'semantic_vad',
                  create_response: true,
                  interrupt_response: true,
                },
              },
              output: { voice: input.voice, speed: input.speed },
            },
            tools: input.tools.map((tool) => ({
              type: 'function' as const,
              name: tool.name,
              description: tool.description,
              parameters: tool.parameters,
            })),
            tool_choice: 'auto',
          },
        },
        input.userRef ? { headers: { 'OpenAI-Safety-Identifier': input.userRef } } : undefined,
      );
      return {
        clientSecret: secret.value,
        expiresAt: new Date(secret.expires_at * 1000),
        model: this.models.realtime,
      };
    } catch (error) {
      throw mapOpenAiError(error);
    }
  }

  async connect(clientSecret: string, offer: string, signal?: AbortSignal) {
    try {
      const response = await this.client
        .withOptions({ apiKey: clientSecret })
        .post('/realtime/calls', {
          body: offer,
          headers: { 'content-type': 'application/sdp', accept: 'application/sdp' },
          signal,
        })
        .asResponse();
      const answer = await response.text();
      const callId = response.headers.get('location')?.split('/').at(-1);
      // Without its id the call could not be ended: better not to begin it.
      if (!callId || !answer.startsWith('v=')) {
        throw new AppError('ai_invalid_output', 'Il servizio vocale ha risposto in modo inatteso');
      }
      return { answer, callId };
    } catch (error) {
      if (error instanceof OpenAI.BadRequestError) {
        throw new AppError('validation_error', 'La richiesta di connessione non è valida', {
          cause: error,
        });
      }
      throw mapOpenAiError(error);
    }
  }

  async hangUp(callId: string): Promise<void> {
    try {
      await this.client.realtime.calls.hangup(callId);
    } catch (error) {
      // A call that is already over is what we wanted.
      if (error instanceof OpenAI.NotFoundError) return;
      throw mapOpenAiError(error);
    }
  }
}

/** Web search through the provider's hosted tool: returns an answer and the pages it cites. */
export class OpenAiWebSearch implements WebSearchProvider {
  constructor(
    private readonly client: OpenAI,
    private readonly model: string,
  ) {}

  async search(input: Parameters<WebSearchProvider['search']>[0]) {
    try {
      const response = await this.client.responses.create(
        {
          model: this.model,
          store: false,
          instructions:
            'Cerca sul web e rispondi in modo sintetico e fattuale, citando le fonti e la data di ciò che può cambiare. ' +
            'Per un prodotto in vendita riporta di ogni negozio il prezzo esatto con la valuta, le spese di spedizione se indicate e la disponibilità. ' +
            'Se non trovi una risposta, dillo. ' +
            `Lingua della risposta: ${input.locale}.`,
          input: input.query,
          tools: [{ type: 'web_search', search_context_size: 'medium' }],
        },
        { signal: input.signal },
      );
      const results = new Map<string, WebSearchResult>();
      for (const item of response.output) {
        if (item.type !== 'message') continue;
        for (const part of item.content) {
          if (part.type !== 'output_text') continue;
          for (const annotation of part.annotations) {
            if (annotation.type !== 'url_citation' || results.has(annotation.url)) continue;
            results.set(annotation.url, {
              title: annotation.title,
              url: annotation.url,
              snippet: part.text
                .slice(Math.max(0, annotation.start_index - 240), annotation.start_index)
                .trim(),
            });
          }
        }
      }
      return {
        answer: response.output_text || null,
        results: [...results.values()].slice(0, input.maxResults),
        usage: {
          inputTokens: response.usage?.input_tokens ?? 0,
          cachedInputTokens: response.usage?.input_tokens_details?.cached_tokens ?? 0,
          outputTokens: response.usage?.output_tokens ?? 0,
        },
      };
    } catch (error) {
      throw mapOpenAiError(error);
    }
  }
}
