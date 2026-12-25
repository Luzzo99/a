import { API, type RunEvent } from '@jarvis/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiClient,
  ConnectionError,
  EventStreamParser,
  type HttpRequest,
  type HttpResponse,
} from '../src/index';

type Answer = HttpResponse | Error | Promise<HttpResponse>;
const PROJECT = '7e6c1c9e-6f0b-4d6a-9f5a-1a2b3c4d5e6f';

let requests: { url: string; request: HttpRequest }[];
let answers: Answer[];
let rejected: (string | null)[];
let tokens: (string | null)[];
let client: ApiClient;

beforeEach(() => {
  requests = [];
  answers = [];
  rejected = [];
  tokens = ['primo'];
  client = new ApiClient({
    baseUrl: () => 'https://api.test',
    fetch: async (url, request) => {
      requests.push({ url, request });
      const answer = answers.shift() ?? json({});
      if (answer instanceof Error) throw answer;
      return answer;
    },
    accessToken: async (refused) => {
      rejected.push(refused);
      return tokens.shift() ?? null;
    },
  });
});

const json = (body: unknown, status = 200): HttpResponse =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
const failure = (code: string, status: number, details?: unknown) =>
  json({ error: { code, message: 'Messaggio', requestId: 'r', details } }, status);
const streamOf = (...chunks: (string | Uint8Array)[]): HttpResponse =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk);
        }
        controller.close();
      },
    }),
  );

describe('ApiClient', () => {
  it('fills in the address and sends the token and the body', async () => {
    answers.push(json({ items: [], nextCursor: null }), json(undefined, 204));
    await client.call(API.listTodos, { query: { status: 'open', projectId: undefined } });
    tokens = ['primo'];
    await client.call(API.setPermission, {
      params: { scope: 'google.calendar:read' },
      body: { granted: true },
    });
    expect(requests[0]).toMatchObject({
      url: 'https://api.test/v1/todos?status=open',
      request: { method: 'GET', headers: { authorization: 'Bearer primo' } },
    });
    expect(requests[0]?.request.headers).not.toHaveProperty('content-type');
    expect(requests[1]).toMatchObject({
      url: expect.stringMatching(/\/google\.calendar%3Aread$/),
      request: { body: '{"granted":true}', headers: { 'content-type': 'application/json' } },
    });
  });

  it('never sends the token to public endpoints', async () => {
    answers.push(json(undefined, 204));
    await client.call(API.forgotPassword, { body: { email: 'a@example.com' } });
    expect(rejected).toEqual([]);
    expect(requests[0]?.request.headers).not.toHaveProperty('authorization');
  });

  it('repeats a request once with a new token when the old one has expired', async () => {
    tokens = ['vecchio', 'nuovo'];
    answers.push(failure('unauthenticated', 401), json({ items: [] }));
    await client.call(API.listProjects);
    expect(rejected).toEqual([null, 'vecchio']);
    expect(requests.map(({ request }) => request.headers.authorization)).toEqual([
      'Bearer vecchio',
      'Bearer nuovo',
    ]);

    // The new one is refused too, or there is none: the user has to sign in again.
    for (const next of ['nuovo', null, 'vecchio']) {
      requests.length = 0;
      tokens = ['vecchio', next];
      answers = [failure('unauthenticated', 401), failure('unauthenticated', 401)];
      await expect(client.call(API.listProjects)).rejects.toMatchObject({
        code: 'unauthenticated',
      });
      expect(requests).toHaveLength(next === 'nuovo' ? 2 : 1);
    }
  });

  it('does not repeat what failed for another reason', async () => {
    tokens = ['primo', 'secondo'];
    answers.push(failure('invalid_credentials', 401));
    await expect(client.call(API.getMe)).rejects.toMatchObject({ code: 'invalid_credentials' });
    expect(requests).toHaveLength(1);
    expect(rejected).toEqual([null]);
  });

  it('reports the token of a closed session, so that the device can forget it', async () => {
    tokens = ['primo', null];
    answers.push(failure('session_revoked', 401));
    await expect(client.call(API.getMe)).rejects.toMatchObject({ code: 'session_revoked' });
    expect(rejected).toEqual([null, 'primo']);
    expect(requests).toHaveLength(1);
  });

  it('tells the errors of the server from those of the network', async () => {
    answers.push(failure('rate_limited', 429, { retryAfterSeconds: 7 }));
    await expect(client.call(API.getMe)).rejects.toMatchObject({
      code: 'rate_limited',
      message: 'Messaggio',
      details: { retryAfterSeconds: 7 },
      retryable: false,
    });
    answers.push(new TypeError('Network request failed'));
    await expect(client.call(API.getMe)).rejects.toBeInstanceOf(ConnectionError);
    // A proxy answers while the server restarts.
    answers.push(new Response('<h1>Bad gateway</h1>', { status: 502 }));
    await expect(client.call(API.getMe)).rejects.toBeInstanceOf(ConnectionError);
  });

  it('refuses answers that do not match the contract', async () => {
    answers.push(json({ id: 1 }));
    await expect(client.call(API.getMe)).rejects.toMatchObject({ code: 'internal_error' });
  });

  it('can be interrupted', async () => {
    const controller = new AbortController();
    controller.abort();
    answers.push(new DOMException('Aborted', 'AbortError'));
    await expect(client.call(API.getMe, {}, { signal: controller.signal })).rejects.toMatchObject({
      code: 'cancelled',
    });
  });

  it('sends files without choosing their content type', async () => {
    const form = new FormData();
    answers.push(json({}));
    await client
      .upload(API.uploadDocument, form, { query: { projectId: PROJECT } })
      .catch(() => null);
    expect(requests[0]?.url).toContain(`projectId=${PROJECT}`);
    expect(requests[0]?.request.body).toBe(form);
    expect(requests[0]?.request.headers).not.toHaveProperty('content-type');
  });

  it('downloads binary data', async () => {
    answers.push(
      new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'audio/mpeg' } }),
    );
    const { data, mimeType } = await client.download(API.speak, { body: { text: 'Ciao' } });
    expect([...new Uint8Array(data)]).toEqual([1, 2, 3]);
    expect(mimeType).toBe('audio/mpeg');
  });

  it('delivers the events it knows', async () => {
    answers.push(
      streamOf(
        ': ok\n\n',
        `data: ${JSON.stringify({ type: 'run.cancelled', runId: PROJECT })}\n\n`,
        'data: {"type":"un.evento.futuro"}\n\n',
        ': ping\n\n',
      ),
    );
    const events: RunEvent[] = [];
    await client.stream(API.watchRun, (event) => events.push(event), { params: { id: PROJECT } });
    expect(events).toEqual([{ type: 'run.cancelled', runId: PROJECT }]);
    expect(requests[0]?.request.headers.accept).toBe('text/event-stream');
  });

  it('ends a stream quietly when asked and with an error when the connection drops', async () => {
    const endless = () => new Response(new ReadableStream<Uint8Array>({ pull: () => undefined }));
    const controller = new AbortController();
    answers.push(endless());
    const watching = client.stream(API.watchEvents, () => undefined, {}, controller);
    setTimeout(() => controller.abort(), 10);
    await watching;

    answers.push(
      new Response(
        new ReadableStream<Uint8Array>({ pull: (stream) => stream.error(new Error('perso')) }),
      ),
    );
    await expect(client.stream(API.watchEvents, () => undefined)).rejects.toBeInstanceOf(
      ConnectionError,
    );
    // Half of an answer is not an answer.
    answers.push(
      new Response(
        new ReadableStream<Uint8Array>({ pull: (stream) => stream.error(new Error('perso')) }),
      ),
    );
    await expect(client.call(API.getMe)).rejects.toBeInstanceOf(ConnectionError);
  });
});

describe('a server that says nothing more', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** How a request is going, without waiting for its end. */
  const watch = (request: Promise<unknown>) => {
    const state = { ending: 'waiting' };
    request.then(
      () => (state.ending = 'done'),
      (error: unknown) => (state.ending = error instanceof ConnectionError ? 'lost' : 'failed'),
    );
    return state;
  };
  /** A stream in the hands of the test. */
  const line = () => {
    let writer!: ReadableStreamDefaultController<Uint8Array>;
    const cancel = vi.fn();
    const start = (controller: typeof writer) => void (writer = controller);
    answers.push(new Response(new ReadableStream<Uint8Array>({ start, cancel })));
    return { cancel, say: (text: string) => writer.enqueue(new TextEncoder().encode(text)) };
  };
  const never = () => new Promise<HttpResponse>(() => undefined);

  it('is noticed in a stream, which lives as long as it gives signs of life', async () => {
    const { say, cancel } = line();
    const onOpen = vi.fn();
    const state = watch(client.stream(API.watchEvents, () => undefined, {}, { onOpen }));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(onOpen).not.toHaveBeenCalled();
    say(': ok\n\n');
    for (let minute = 0; minute < 20; minute += 1) {
      await vi.advanceTimersByTimeAsync(15_000);
      say(': ping\n\n');
    }
    await vi.advanceTimersByTimeAsync(39_000);
    expect(state.ending).toBe('waiting');
    expect(onOpen).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(state.ending).toBe('lost');
    expect(cancel).toHaveBeenCalled();
  });

  it('is noticed even when the system does not interrupt the request', async () => {
    answers.push(never(), never(), never());
    const plain = watch(client.call(API.getMe));
    const slow = watch(client.call(API.getMe, {}, { timeoutMs: 100_000 }));
    const stream = watch(client.stream(API.watchEvents, () => undefined));
    await vi.advanceTimersByTimeAsync(39_000);
    expect(stream.ending).toBe('waiting');
    await vi.advanceTimersByTimeAsync(20_000);
    expect([stream.ending, plain.ending]).toEqual(['lost', 'waiting']);
    await vi.advanceTimersByTimeAsync(40_000);
    expect([plain.ending, slow.ending]).toEqual(['lost', 'waiting']);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(slow.ending).toBe('lost');
    expect(requests.every(({ request }) => request.signal?.aborted)).toBe(true);
  });

  it('may do so while it sends a file, which is given more time', async () => {
    const body = new ReadableStream<Uint8Array>({ pull: () => undefined });
    answers.push(new Response(body), never());
    const download = watch(client.download(API.exportData));
    const upload = watch(client.upload(API.transcribe, new FormData()));
    await vi.advanceTimersByTimeAsync(199_000);
    expect([download.ending, upload.ending]).toEqual(['waiting', 'waiting']);
    await vi.advanceTimersByTimeAsync(2_000);
    expect([download.ending, upload.ending]).toEqual(['lost', 'lost']);
  });
});

describe('EventStreamParser', () => {
  const read = (chunks: Uint8Array[]) => {
    const found: unknown[] = [];
    const parser = new EventStreamParser((data) => found.push(data));
    for (const chunk of chunks) parser.push(chunk);
    return found;
  };

  it('does not care where the chunks are cut, even inside a letter', () => {
    const bytes = new TextEncoder().encode(
      ': ping\n\ndata: {"a":"perché 🙂"}\n\ndata: [1,\ndata: 2]\n\n',
    );
    const expected = [{ a: 'perché 🙂' }, [1, 2]];
    expect(read([bytes])).toEqual(expected);
    expect(read([...bytes].map((byte) => new Uint8Array([byte])))).toEqual(expected);
  });

  it('skips what is not JSON and waits for the end of an event', () => {
    const encode = (text: string) => new TextEncoder().encode(text);
    expect(read([encode('data: rotto\n\ndata: {"b":1}\n\ndata: {"c"')])).toEqual([{ b: 1 }]);
  });
});
