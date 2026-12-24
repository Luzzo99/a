import { API } from '@jarvis/types';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { codeOf, eventually } from '../support/errors';
import { Harness, type TestUser } from '../support/harness';
import { MockServer, type MockAnswer, type MockRequest } from '../support/http';

/** The parts of a request to the Responses API that these tests look at. */
interface Ask {
  model: string;
  stream?: boolean;
  store: boolean;
  instructions: string;
  safety_identifier: string;
  input: Record<string, unknown>[];
  tools?: { name: string; strict: boolean }[];
  text?: { format: { name: string } };
}

const message = (text: string) => ({
  type: 'message',
  id: 'msg',
  role: 'assistant',
  status: 'completed',
  content: [{ type: 'output_text', text, annotations: [] }],
});
const respond = (output: unknown[]) => ({
  id: 'resp',
  object: 'response',
  status: 'completed',
  model: 'gpt-prova',
  output,
  usage: {
    input_tokens: 1_000,
    input_tokens_details: { cached_tokens: 0 },
    output_tokens: 100,
    output_tokens_details: { reasoning_tokens: 0 },
    total_tokens: 1_100,
  },
});
function streamed(output: unknown[], text = ''): MockAnswer {
  const events = [
    ...(text.match(/\S+\s*/g) ?? []).map((delta) => ({
      type: 'response.output_text.delta',
      delta,
    })),
    { type: 'response.completed', response: respond(output) },
  ];
  return {
    headers: { 'content-type': 'text/event-stream' },
    body: events
      .map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
      .join(''),
  };
}

/** Answers prepared for the next requests of the agent. */
let answers: MockAnswer[] = [];
let asks: Ask[] = [];
const vectorOf = (text: string) =>
  Array.from({ length: 1536 }, (_, index) =>
    text.toLowerCase().includes('mare') === index % 2 > 0 ? 1 : 0,
  );

const openai = new MockServer((request: MockRequest): MockAnswer => {
  const path = request.url.pathname;
  if (path === '/v1/responses') {
    const ask = JSON.parse(request.body) as Ask;
    if (ask.stream) {
      asks.push(ask);
      return answers.shift() ?? streamed([message('Fatto.')], 'Fatto.');
    }
    // Titles and memories, written after the answer.
    const title = ask.text?.format.name === 'conversation_title';
    return {
      body: respond([message(title ? '{"title":"Un titolo breve"}' : '{"operations":[]}')]),
    };
  }
  if (path === '/v1/embeddings') {
    const { input } = JSON.parse(request.body) as { input: string[] };
    return {
      body: {
        object: 'list',
        model: 'e',
        data: input.map((text, index) => ({
          object: 'embedding',
          index,
          // The SDK asks for base64 to save time.
          embedding: Buffer.from(new Float32Array(vectorOf(text)).buffer).toString('base64'),
        })),
        usage: { prompt_tokens: 5, total_tokens: 5 },
      },
    };
  }
  if (path === '/v1/realtime/client_secrets') {
    return { body: { value: 'ek_temporanea', expires_at: Date.now() / 1000 + 90, session: {} } };
  }
  if (path === '/v1/realtime/calls') {
    return {
      status: 201,
      headers: { location: '/v1/realtime/calls/rtc_42', 'content-type': 'application/sdp' },
      body: 'v=0\r\nrisposta',
    };
  }
  if (path === '/v1/realtime/calls/rtc_42/hangup') return { body: {} };
  if (path === '/v1/audio/transcriptions') return { body: { text: ' Buongiorno ' } };
  if (path === '/v1/audio/speech') {
    return { headers: { 'content-type': 'audio/mpeg' }, body: Buffer.from('mp3') };
  }
  return { status: 404, body: { error: { message: 'unknown' } } };
});

let server: Harness;
let user: TestUser;
beforeAll(async () => {
  await openai.start();
  server = await Harness.start({
    configuredAi: true,
    env: { OPENAI_API_KEY: 'sk-del-server', OPENAI_BASE_URL: `${openai.url}/v1` },
  });
  user = await server.signUp();
});
afterEach(async () => {
  await server.idle();
  answers = [];
  asks = [];
  openai.take();
});
afterAll(async () => {
  await server.close();
  await openai.stop();
});

describe('a server with an OpenAI key', () => {
  it('says what it can do', async () => {
    expect(await user.api.call(API.getCapabilities)).toMatchObject({
      ai: 'openai',
      voiceRealtime: true,
      speech: true,
      webSearch: true,
    });
  });

  it('answers, uses tools and gives the reasoning back without storing anything', async () => {
    const reasoning = { type: 'reasoning', id: 'rs', summary: [], encrypted_content: 'opaco' };
    const call = {
      type: 'function_call',
      id: 'fc',
      call_id: 'call_1',
      name: 'todo_create',
      arguments: JSON.stringify({
        title: 'Comprare il pane',
        notes: null,
        priority: null,
        due: null,
        projectId: null,
      }),
      status: 'completed',
    };
    answers = [
      streamed([reasoning, call]),
      streamed([message('Aggiunto alla lista.')], 'Aggiunto alla lista.'),
    ];
    const { last, events } = await server.say(user, 'Ricordami il pane');
    expect(last).toMatchObject({
      type: 'run.completed',
      message: { content: 'Aggiunto alla lista.', activities: [{ tool: 'todo_create' }] },
    });
    expect(events.some((event) => event.type === 'run.delta')).toBe(true);

    const [first, second] = asks;
    expect(first).toMatchObject({ model: 'gpt-6.2-sol', store: false });
    expect(first?.tools?.every((tool) => tool.strict)).toBe(true);
    expect(second?.input.slice(-3)).toMatchObject([
      reasoning,
      call,
      { type: 'function_call_output', call_id: 'call_1' },
    ]);
    // The provider knows the user only by a pseudonym.
    const sent = JSON.stringify(asks);
    expect(first?.safety_identifier).toMatch(/^[\w-]{16,64}$/);
    expect(sent).not.toContain(user.user.id);
    expect(sent).not.toContain(user.user.email);
    expect(openai.requests.map(({ headers }) => headers.authorization)).toContain(
      'Bearer sk-del-server',
    );
    await eventually(async () => {
      const { items } = await user.api.call(API.listConversations, { query: {} });
      expect(items[0]?.title).toBe('Un titolo breve');
    });
  });

  it('finds memories by their meaning', async () => {
    for (const content of ['Adora la montagna', 'Ha una casa al mare']) {
      await user.api.call(API.createMemory, { body: { content, kind: 'fact' } });
    }
    const { items } = await user.api.call(API.searchMemories, { query: { q: 'vacanze di mare' } });
    expect(items[0]?.memory.content).toBe('Ha una casa al mare');
  });

  it('opens and closes a call without giving any key to the phone', async () => {
    const session = await user.api.call(API.createVoiceSession, { body: { conversationId: null } });
    const params = { id: session.id };
    const { answer } = await user.api.call(API.connectVoiceSession, {
      params,
      body: { token: session.token, offer: 'v=0\r\nofferta' },
    });
    expect(answer).toBe('v=0\r\nrisposta');
    await user.api.call(API.endVoiceSession, { params });
    await server.idle();
    const requests = openai.requests.filter(({ url }) => url.pathname.includes('realtime'));
    expect(requests.map(({ url, headers }) => [url.pathname, headers.authorization])).toEqual([
      ['/v1/realtime/client_secrets', 'Bearer sk-del-server'],
      ['/v1/realtime/calls', 'Bearer ek_temporanea'],
      ['/v1/realtime/calls/rtc_42/hangup', 'Bearer sk-del-server'],
    ]);
    expect(requests[1]?.body).toBe('v=0\r\nofferta');
    expect(JSON.stringify(session)).not.toMatch(/ek_temporanea|sk-del-server/);
  });

  it('listens and reads aloud', async () => {
    const form = new FormData();
    form.append('file', new Blob(['audio'], { type: 'audio/m4a' }), 'voce.m4a');
    expect(await user.api.upload(API.transcribe, form)).toEqual({ text: 'Buongiorno' });
    const { data } = await user.api.download(API.speak, { body: { text: 'Ciao' } });
    expect(Buffer.from(data).toString()).toBe('mp3');
  });

  it('survives a temporary failure and explains a lasting one', async () => {
    answers = [{ status: 500, body: { error: { message: 'guasto' } } }];
    expect((await server.say(user, 'Ci sei?')).last.type).toBe('run.completed');

    answers = [{ status: 401, body: { error: { message: 'Incorrect API key: sk-del-server' } } }];
    const { last } = await server.say(user, 'E adesso?');
    expect(last).toMatchObject({ type: 'run.failed', error: { code: 'ai_not_configured' } });
    expect(JSON.stringify(last)).not.toContain('sk-del-server');
    server.takeErrors();
  });

  it('refuses audio that nobody can understand', async () => {
    const { handler } = openai;
    openai.handler = () => ({ status: 400, body: { error: { message: 'bad audio' } } });
    const form = new FormData();
    form.append('file', new Blob(['rumore'], { type: 'audio/m4a' }), 'voce.m4a');
    expect(await codeOf(user.api.upload(API.transcribe, form))).toBe('validation_error');
    openai.handler = handler;
  });
});
