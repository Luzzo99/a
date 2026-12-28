import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createOpenAiClient,
  OpenAiChatModel,
  OpenAiEmbeddingModel,
  OpenAiRealtime,
  OpenAiSpeech,
  OpenAiWebSearch,
  type ModelEvent,
} from '../src';

interface Recorded {
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
  body: string;
}
interface Reply {
  status?: number;
  json?: unknown;
  sse?: unknown[];
  bytes?: Buffer;
  text?: string;
  headers?: Record<string, string>;
}

let server: Server;
let baseUrl: string;
let requests: Recorded[];
let replies: Reply[];

beforeEach(async () => {
  requests = [];
  replies = [];
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      requests.push({
        method: request.method ?? '',
        path: request.url ?? '',
        headers: request.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      const reply = replies.shift() ?? { status: 500, json: { error: { message: 'no reply' } } };
      if (reply.sse) {
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const event of reply.sse) {
          response.write(
            `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`,
          );
        }
        response.end();
      } else if (reply.bytes) {
        response.writeHead(200, { 'content-type': 'audio/mpeg' });
        response.end(reply.bytes);
      } else if (reply.text !== undefined) {
        response.writeHead(reply.status ?? 200, reply.headers);
        response.end(reply.text);
      } else {
        response.writeHead(reply.status ?? 200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(reply.json));
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});

afterEach(() => new Promise((resolve) => server.close(resolve)));

const client = (maxRetries = 0) =>
  createOpenAiClient({ apiKey: 'sk-test', baseUrl }).withOptions({ maxRetries });
const chat = (reasoning = true) =>
  new OpenAiChatModel({
    client: client(),
    models: { smart: 'model-smart', fast: 'model-fast' },
    reasoning,
  });

function response(output: unknown[], extra: object = {}) {
  return {
    id: 'resp_1',
    object: 'response',
    status: 'completed',
    model: 'model-smart-2026',
    output,
    usage: {
      input_tokens: 12,
      input_tokens_details: { cached_tokens: 4 },
      output_tokens: 7,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: 19,
    },
    ...extra,
  };
}
const message = (text: string) => ({
  type: 'message',
  id: 'msg_1',
  role: 'assistant',
  status: 'completed',
  content: [{ type: 'output_text', text, annotations: [] }],
});
const reasoning = { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'opaque' };
const functionCall = {
  type: 'function_call',
  id: 'fc_1',
  call_id: 'call_1',
  name: 'reminders_create',
  arguments: '{"title":"latte"}',
  status: 'completed',
};

describe('OpenAiChatModel', () => {
  it('sends a stateless request and reads the answer', async () => {
    replies.push({ json: response([message('Ciao')]) });
    const result = await chat().generate({
      tier: 'smart',
      system: 'Sei JARVIS',
      messages: [{ role: 'user', content: 'Ciao' }],
      userRef: 'u_hash',
    });

    expect(result).toMatchObject({
      text: 'Ciao',
      finish: 'stop',
      usage: { inputTokens: 12, cachedInputTokens: 4, outputTokens: 7 },
    });
    expect(requests[0]).toMatchObject({ method: 'POST', path: '/v1/responses' });
    expect(requests[0]?.headers.authorization).toBe('Bearer sk-test');
    expect(JSON.parse(requests[0]?.body ?? '')).toMatchObject({
      model: 'model-smart',
      instructions: 'Sei JARVIS',
      store: false,
      include: ['reasoning.encrypted_content'],
      safety_identifier: 'u_hash',
      input: [{ role: 'user', content: 'Ciao' }],
    });
  });

  it('streams text and returns the final result', async () => {
    replies.push({
      sse: [
        { type: 'response.created', response: response([], { status: 'in_progress' }) },
        { type: 'response.output_text.delta', delta: 'Buon', item_id: 'msg_1' },
        { type: 'response.output_text.delta', delta: 'giorno', item_id: 'msg_1' },
        { type: 'response.completed', response: response([message('Buongiorno')]) },
      ],
    });
    const events: ModelEvent[] = [];
    for await (const event of chat().stream({ tier: 'fast', system: '', messages: [] })) {
      events.push(event);
    }
    expect(events.slice(0, 2)).toEqual([
      { type: 'text_delta', text: 'Buon' },
      { type: 'text_delta', text: 'giorno' },
    ]);
    expect(events[2]).toMatchObject({ type: 'completed', result: { text: 'Buongiorno' } });
    expect(JSON.parse(requests[0]?.body ?? '')).toMatchObject({
      model: 'model-fast',
      stream: true,
    });
  });

  it('replays reasoning and tool calls on the next turn', async () => {
    replies.push({ json: response([reasoning, functionCall]) });
    const first = await chat().generate({
      tier: 'smart',
      system: '',
      messages: [{ role: 'user', content: 'ricordami il latte' }],
      tools: [
        {
          name: 'reminders_create',
          description: 'd',
          parameters: { type: 'object' },
          strict: true,
        },
      ],
    });
    expect(first.finish).toBe('tool_calls');
    expect(first.toolCalls).toEqual([
      { id: 'call_1', name: 'reminders_create', arguments: '{"title":"latte"}' },
    ]);

    replies.push({ json: response([message('Fatto')]) });
    await chat().generate({
      tier: 'smart',
      system: '',
      messages: [
        { role: 'user', content: 'ricordami il latte' },
        {
          role: 'assistant',
          content: '',
          toolCalls: first.toolCalls,
          providerState: first.providerState,
        },
        { role: 'tool', toolCallId: 'call_1', toolName: 'reminders_create', content: 'ok' },
      ],
    });
    expect(JSON.parse(requests[1]?.body ?? '').input).toEqual([
      { role: 'user', content: 'ricordami il latte' },
      reasoning,
      functionCall,
      { type: 'function_call_output', call_id: 'call_1', output: 'ok' },
    ]);
  });

  it('discards tool calls cut by the token limit', async () => {
    replies.push({
      json: response([{ ...functionCall, arguments: '{"title":' }], {
        status: 'incomplete',
        incomplete_details: { reason: 'max_output_tokens' },
      }),
    });
    const result = await chat().generate({ tier: 'smart', system: '', messages: [] });
    expect(result).toMatchObject({ finish: 'length', toolCalls: [] });
  });

  it('reports refusals', async () => {
    replies.push({
      json: response([
        { type: 'message', role: 'assistant', content: [{ type: 'refusal', refusal: 'No' }] },
      ]),
    });
    await expect(
      chat().generate({ tier: 'smart', system: '', messages: [] }),
    ).resolves.toMatchObject({ finish: 'refusal', text: 'No' });
  });

  it('omits reasoning options for models that do not support them', async () => {
    replies.push({ json: response([message('ok')]) });
    await chat(false).generate({ tier: 'smart', system: '', messages: [], effort: 'high' });
    const body = JSON.parse(requests[0]?.body ?? '');
    expect(body).not.toHaveProperty('reasoning');
    expect(body).not.toHaveProperty('include');
  });

  it.each([
    [401, {}, 'ai_not_configured', false],
    [404, {}, 'ai_not_configured', false],
    [429, { code: 'rate_limit_exceeded' }, 'ai_rate_limited', true],
    [429, { code: 'insufficient_quota' }, 'ai_unavailable', false],
    [400, {}, 'internal_error', false],
    [400, { code: 'invalid_image_format' }, 'unsupported_media_type', false],
    [500, {}, 'ai_unavailable', true],
  ])('maps HTTP %i %j to %s', async (status, error, code, retryable) => {
    replies.push({ status, json: { error: { message: 'dettaglio interno', ...error } } });
    await expect(
      chat().generate({ tier: 'smart', system: '', messages: [] }),
    ).rejects.toMatchObject({ code, retryable });
  });

  it('sends a photo among the words, and says when it cannot be opened', async () => {
    const failed = { ...response([]), status: 'failed', error: { code: 'image_parse_error' } };
    replies.push({ sse: [{ type: 'response.failed', response: failed }] });
    const consume = async () => {
      const url = 'data:image/png;base64,AAAA';
      const content = [
        { type: 'image' as const, url },
        { type: 'text' as const, text: 'Chi è?' },
      ];
      const messages = [{ role: 'user' as const, content }];
      for await (const _event of chat().stream({ tier: 'smart', system: '', messages }));
    };
    await expect(consume()).rejects.toMatchObject({ code: 'unsupported_media_type' });
    expect(JSON.parse(requests[0]?.body ?? '')).toMatchObject({
      input: [
        {
          role: 'user',
          content: [
            { type: 'input_image', image_url: 'data:image/png;base64,AAAA', detail: 'auto' },
            { type: 'input_text', text: 'Chi è?' },
          ],
        },
      ],
    });
  });

  it('fails when the stream ends without a final event', async () => {
    replies.push({ sse: [{ type: 'response.output_text.delta', delta: 'a metà' }] });
    const consume = async () => {
      for await (const _event of chat().stream({ tier: 'smart', system: '', messages: [] }));
    };
    await expect(consume()).rejects.toMatchObject({ code: 'ai_unavailable' });
  });
});

describe('other OpenAI services', () => {
  it('keeps the order of embeddings', async () => {
    replies.push({
      json: {
        data: [
          { index: 1, embedding: [0, 1] },
          { index: 0, embedding: [1, 0] },
        ],
        usage: { total_tokens: 5, prompt_tokens: 5 },
      },
    });
    const model = new OpenAiEmbeddingModel(client(), 'embed', 2);
    await expect(model.embed(['a', 'b'])).resolves.toMatchObject({
      vectors: [
        [1, 0],
        [0, 1],
      ],
      usage: { inputTokens: 5 },
    });
    expect(model.id).toBe('openai:embed:2');
  });

  it.each([
    // Safari records in the format of the iPhone, whatever the name given to the file.
    ['audio/mp4;codecs=mp4a.40.2', 'voce.webm', 'voce.m4a'],
    ['audio/webm', 'registrazione', 'voce.webm'],
    ['audio/x-m4a', 'recording-1.m4a', 'voce.m4a'],
    ['application/octet-stream', 'recording-1.m4a', 'recording-1.m4a'],
  ])('sends a recording of type %s with the right name', async (mimeType, fileName, name) => {
    replies.push({ json: { text: ' Accendi la luce ' } });
    const speech = new OpenAiSpeech(client(), { transcription: 'stt-model', speech: 'tts-model' });
    const audio = new TextEncoder().encode('registrazione');
    await expect(speech.transcribe({ audio, fileName, mimeType, language: 'it' })).resolves.toBe(
      'Accendi la luce',
    );
    expect(requests[0]?.path).toBe('/v1/audio/transcriptions');
    for (const part of [`filename="${name}"`, 'stt-model', 'name="language"\r\n\r\nit'])
      expect(requests[0]?.body).toContain(part);
  });

  it('creates an ephemeral realtime secret with tools and transcription', async () => {
    replies.push({ json: { value: 'ek_123', expires_at: 1_800_000_000, session: {} } });
    const session = await new OpenAiRealtime(client(), {
      realtime: 'realtime-model',
      transcription: 'stt-model',
    }).createSession({
      instructions: 'Parla in italiano',
      voice: 'marin',
      speed: 1,
      language: 'it',
      tools: [{ name: 't', description: 'd', parameters: { type: 'object' }, strict: true }],
      secretTtlSeconds: 60,
      userRef: 'u_hash',
    });
    expect(session).toEqual({
      clientSecret: 'ek_123',
      expiresAt: new Date(1_800_000_000_000),
      model: 'realtime-model',
    });
    expect(requests[0]?.path).toBe('/v1/realtime/client_secrets');
    expect(requests[0]?.headers['openai-safety-identifier']).toBe('u_hash');
    expect(JSON.parse(requests[0]?.body ?? '')).toMatchObject({
      expires_after: { anchor: 'created_at', seconds: 60 },
      session: {
        type: 'realtime',
        model: 'realtime-model',
        audio: {
          input: {
            transcription: { model: 'stt-model', language: 'it' },
            turn_detection: { interrupt_response: true },
          },
          output: { voice: 'marin' },
        },
        tools: [{ type: 'function', name: 't' }],
      },
    });
  });

  it('opens a call with the temporary secret and ends it with the key of the server', async () => {
    const realtime = new OpenAiRealtime(client(), { realtime: 'm', transcription: 't' });
    replies.push({
      status: 201,
      text: 'v=0\r\nanswer',
      headers: { location: '/v1/realtime/calls/rtc_123' },
    });
    await expect(realtime.connect('ek_123', 'v=0\r\noffer')).resolves.toEqual({
      answer: 'v=0\r\nanswer',
      callId: 'rtc_123',
    });
    expect(requests[0]).toMatchObject({
      method: 'POST',
      path: '/v1/realtime/calls',
      body: 'v=0\r\noffer',
    });
    expect(requests[0]?.headers).toMatchObject({
      authorization: 'Bearer ek_123',
      'content-type': 'application/sdp',
    });

    replies.push({ json: {} });
    await realtime.hangUp('rtc_123');
    expect(requests[1]?.path).toBe('/v1/realtime/calls/rtc_123/hangup');
    expect(requests[1]?.headers.authorization).toBe('Bearer sk-test');
    // Already over: that is what was wanted.
    replies.push({ status: 404, json: { error: { message: 'not found' } } });
    await realtime.hangUp('rtc_123');
    replies.push({ status: 500, json: { error: { message: 'broken' } } });
    await expect(realtime.hangUp('rtc_123')).rejects.toMatchObject({ code: 'ai_unavailable' });
  });

  it('does not begin a call that it could not end', async () => {
    const realtime = new OpenAiRealtime(client(), { realtime: 'm', transcription: 't' });
    replies.push({ status: 201, text: 'v=0\r\nanswer' });
    await expect(realtime.connect('ek_1', 'v=0\r\n')).rejects.toMatchObject({
      code: 'ai_invalid_output',
    });
    replies.push({ status: 400, json: { error: { message: 'bad sdp' } } });
    await expect(realtime.connect('ek_1', 'v=0\r\n')).rejects.toMatchObject({
      code: 'validation_error',
    });
  });

  it('transcribes and synthesises audio', async () => {
    const speech = new OpenAiSpeech(client(), { transcription: 'stt', speech: 'tts' });
    replies.push({ json: { text: ' Ciao Jarvis ' } });
    await expect(
      speech.transcribe({
        audio: new Uint8Array([1, 2, 3]),
        fileName: 'voce.m4a',
        mimeType: 'audio/mp4',
        language: 'it',
      }),
    ).resolves.toBe('Ciao Jarvis');
    expect(requests[0]?.headers['content-type']).toContain('multipart/form-data');
    expect(requests[0]?.body).toContain('voce.m4a');

    replies.push({ bytes: Buffer.from('mp3') });
    const spoken = await speech.synthesize({ text: 'Ciao', voice: 'marin' });
    expect(Buffer.from(spoken.audio).toString()).toBe('mp3');
    expect(spoken.mimeType).toBe('audio/mpeg');
  });

  it('extracts the cited pages from a web search', async () => {
    const text = 'Roma è la capitale (fonte).';
    replies.push({
      json: response([
        { type: 'web_search_call', id: 'ws_1', status: 'completed' },
        {
          type: 'message',
          role: 'assistant',
          content: [
            {
              type: 'output_text',
              text,
              annotations: [
                {
                  type: 'url_citation',
                  url: 'https://it.wikipedia.org/wiki/Roma',
                  title: 'Roma',
                  start_index: 19,
                  end_index: 26,
                },
              ],
            },
          ],
        },
      ]),
    });
    const found = await new OpenAiWebSearch(client(), 'search-model').search({
      query: 'capitale italiana',
      maxResults: 5,
      locale: 'it',
    });
    expect(found.answer).toBe(text);
    expect(found.results).toEqual([
      { title: 'Roma', url: 'https://it.wikipedia.org/wiki/Roma', snippet: 'Roma è la capitale' },
    ]);
    expect(JSON.parse(requests[0]?.body ?? '').tools[0].type).toBe('web_search');
  });
});
