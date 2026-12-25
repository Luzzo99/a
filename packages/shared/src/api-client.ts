import {
  ApiErrorBodySchema,
  type Endpoint,
  type EndpointEvent,
  type EndpointInput,
  type EndpointResponse,
  type ErrorCode,
} from '@jarvis/types';
import { AppError, isAppError } from './errors';

/** The part of a `fetch` response the client uses. Browsers, Node and React Native all have it. */
export interface HttpResponse {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
  body: {
    getReader(): {
      read(): Promise<{ done: boolean; value?: Uint8Array | undefined }>;
      cancel(): Promise<void>;
    };
  } | null;
}
export interface HttpRequest {
  method: string;
  headers: Record<string, string>;
  /** A string or a `FormData`. */
  body?: unknown;
  signal?: AbortSignal;
}
export type HttpFetch = (url: string, request: HttpRequest) => Promise<HttpResponse>;

/** The server did not answer: no network, wrong address or server switched off. */
export class ConnectionError extends Error {
  constructor(cause: unknown) {
    super('Server non raggiungibile', { cause });
    this.name = 'ConnectionError';
  }
}

/** In a stream the server says something every 15 seconds, even when nothing happens. */
const SILENCE_MS = 40_000;
const ANSWER_MS = 60_000;
/** A little more than what the server allows for a file to arrive. */
const FILE_MS = 200_000;

/** Not every 401: a wrong password must not look like a session to renew. */
const REFUSED_TOKEN: ReadonlySet<ErrorCode> = new Set(['unauthenticated', 'session_revoked']);

export interface ApiClientOptions {
  baseUrl: () => string;
  fetch: HttpFetch;
  /**
   * Access token for the next request, or null when nobody is signed in. `rejected` is the token
   * the server has just refused: a different one is expected in return.
   */
  accessToken?: (rejected: string | null) => Promise<string | null>;
}

type Part = 'params' | 'query' | 'body';
type PartOf<E extends Endpoint> = {
  [K in Part]: EndpointInput<E, K> extends undefined ? never : K;
}[Part];
/** A query with nothing compulsory in it can be left out. */
type OptionalPart<E extends Endpoint> =
  Record<never, never> extends EndpointInput<E, 'query'> ? 'query' : never;
/** Everything an endpoint needs to be called. */
export type EndpointRequest<E extends Endpoint> = {
  [K in Exclude<PartOf<E>, OptionalPart<E>>]: EndpointInput<E, K>;
} & { [K in OptionalPart<E>]?: EndpointInput<E, K> };
interface Options {
  signal?: AbortSignal;
}
interface CallOptions extends Options {
  /** For answers that can take longer than usual. */
  timeoutMs?: number;
}
interface StreamOptions extends Options {
  /** The first sign of life of the server, which comes at once. */
  onOpen?: () => void;
}
/** The input can be left out only when there is nothing compulsory in it. */
type Arguments<E extends Endpoint, O extends Options = Options> =
  Record<never, never> extends EndpointRequest<E>
    ? [input?: EndpointRequest<E>, options?: O]
    : [input: EndpointRequest<E>, options?: O];

interface RawInput {
  params?: Record<string, unknown>;
  query?: Record<string, unknown>;
  body?: unknown;
}

/**
 * Calls the endpoints of the contract, with typed inputs and validated answers. Nothing waits for
 * ever: a phone that changes network is often not told that its connections are dead.
 */
export class ApiClient {
  constructor(private readonly options: ApiClientOptions) {}

  async call<E extends Endpoint>(
    endpoint: E,
    ...[input, options]: Arguments<E, CallOptions>
  ): Promise<EndpointResponse<E>> {
    return patiently(options?.timeoutMs ?? ANSWER_MS, options?.signal, async ({ signal }) =>
      this.parse(endpoint, await this.send(endpoint, input ?? {}, signal)),
    );
  }

  /** Sends a file. `form` is a `FormData` with one file in it. */
  async upload<E extends Endpoint & { upload: true }>(
    endpoint: E,
    form: unknown,
    input: Omit<EndpointRequest<E>, 'body'> = {} as never,
    options?: Options,
  ): Promise<EndpointResponse<E>> {
    return patiently(FILE_MS, options?.signal, async ({ signal }) =>
      this.parse(endpoint, await this.send(endpoint, input, signal, form)),
    );
  }

  async download<E extends Endpoint & { binary: true }>(
    endpoint: E,
    ...[input, options]: Arguments<E>
  ): Promise<{ data: ArrayBuffer; mimeType: string }> {
    return patiently(ANSWER_MS, options?.signal, async ({ signal, wait }) => {
      const response = await this.send(endpoint, input ?? {}, signal);
      wait(FILE_MS);
      return {
        data: await response.arrayBuffer(),
        mimeType: response.headers.get('content-type') ?? 'application/octet-stream',
      };
    });
  }

  /** Delivers the events of a stream until it ends. Events it does not know are skipped. */
  async stream<E extends Endpoint>(
    endpoint: E,
    onEvent: (event: EndpointEvent<E>) => void,
    ...[input, options]: Arguments<E, StreamOptions>
  ): Promise<void> {
    const parser = new EventStreamParser((data) => {
      const event = endpoint.events?.safeParse(data);
      if (event?.success) onEvent(event.data as EndpointEvent<E>);
    });
    try {
      await patiently(SILENCE_MS, options?.signal, async ({ signal, wait }) => {
        const response = await this.send(endpoint, input ?? {}, signal);
        const reader = response.body?.getReader();
        if (!reader) throw new Error('Streaming not supported');
        const stop = () => void reader.cancel().catch(() => undefined);
        signal.addEventListener('abort', stop, { once: true });
        try {
          for (let first = true; ; first = false) {
            const { done, value } = await reader.read();
            if (done || signal.aborted) return;
            wait(SILENCE_MS);
            if (first) options?.onOpen?.();
            if (value) parser.push(value);
          }
        } finally {
          stop();
        }
      });
    } catch (error) {
      if (!options?.signal?.aborted) throw error;
    }
  }

  private async parse<E extends Endpoint>(
    endpoint: E,
    response: HttpResponse,
  ): Promise<EndpointResponse<E>> {
    if (!endpoint.response) return undefined as EndpointResponse<E>;
    const parsed = endpoint.response.safeParse(parseJson(await response.text()));
    if (parsed.success) return parsed.data as EndpointResponse<E>;
    throw new AppError('internal_error', "Risposta inattesa del server: aggiorna l'app", {
      cause: parsed.error,
    });
  }

  private async send(
    endpoint: Endpoint,
    input: RawInput,
    signal: AbortSignal,
    form?: unknown,
  ): Promise<HttpResponse> {
    const { accessToken } = this.options;
    const token = endpoint.public ? null : ((await accessToken?.(null)) ?? null);
    try {
      return await this.sendOnce(endpoint, input, signal, form, token);
    } catch (error) {
      if (!token || !isAppError(error) || !REFUSED_TOKEN.has(error.code)) throw error;
      const renewed = (await accessToken?.(token)) ?? null;
      if (!renewed || renewed === token) throw error;
      return this.sendOnce(endpoint, input, signal, form, renewed);
    }
  }

  private async sendOnce(
    endpoint: Endpoint,
    input: RawInput,
    signal: AbortSignal,
    form: unknown,
    token: string | null,
  ): Promise<HttpResponse> {
    const address = `${this.options.baseUrl()}${buildPath(endpoint.path, input)}`;
    const response = await this.options.fetch(address, {
      method: endpoint.method,
      headers: {
        accept: endpoint.events ? 'text/event-stream' : '*/*',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(endpoint.body ? { 'content-type': 'application/json' } : {}),
      },
      ...(form ? { body: form } : {}),
      ...(endpoint.body ? { body: JSON.stringify(input.body ?? {}) } : {}),
      signal,
    });
    if (response.ok) return response;
    const body = ApiErrorBodySchema.safeParse(parseJson(await response.text()));
    if (body.success) {
      const { code, message, details } = body.data.error;
      throw new AppError(code, message, { details });
    }
    // Something between the app and the server answered in its place, such as a proxy.
    throw new Error(`HTTP ${response.status}`);
  }
}

interface Waiting {
  /** Aborted when the time is over, or when the caller gives up. */
  signal: AbortSignal;
  /** Starts to count again. */
  wait: (ms: number) => void;
}

/** Runs a request. Whatever fails before the server has said what is wrong is a lost connection. */
async function patiently<T>(
  ms: number,
  caller: AbortSignal | undefined,
  request: (waiting: Waiting) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let giveUp: (error: Error) => void;
  // Not every system interrupts a request at once: the wait ends anyway.
  const silence = new Promise<never>((_resolve, reject) => (giveUp = reject));
  const wait = (time: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      giveUp(new Error('The server says nothing'));
      abort();
    }, time);
  };
  if (caller?.aborted) abort();
  caller?.addEventListener('abort', abort, { once: true });
  wait(ms);
  try {
    return await Promise.race([request({ signal: controller.signal, wait }), silence]);
  } catch (error) {
    if (caller?.aborted) throw new AppError('cancelled', 'Operazione annullata', { cause: error });
    throw isAppError(error) || error instanceof ConnectionError
      ? error
      : new ConnectionError(error);
  } finally {
    clearTimeout(timer);
    caller?.removeEventListener('abort', abort);
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function buildPath(path: string, { params = {}, query = {} }: RawInput): string {
  const filled = path.replace(/:(\w+)/g, (_match, name: string) =>
    encodeURIComponent(String(params[name])),
  );
  const pairs = Object.entries(query)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([name, value]) => `${name}=${encodeURIComponent(String(value))}`);
  return pairs.length > 0 ? `${filled}?${pairs.join('&')}` : filled;
}

/** Reads the `data` lines of Server-Sent Events, whatever the way they are split into chunks. */
export class EventStreamParser {
  private readonly decoder = new TextDecoder();
  private buffer = '';

  constructor(private readonly onData: (data: unknown) => void) {}

  push(chunk: Uint8Array): void {
    this.buffer += this.decoder.decode(chunk, { stream: true });
    for (;;) {
      const end = this.buffer.indexOf('\n\n');
      if (end < 0) return;
      const block = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + 2);
      const data = block
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n');
      const value = parseJson(data);
      if (value !== undefined) this.onData(value);
    }
  }
}
