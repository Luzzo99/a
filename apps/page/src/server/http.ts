import { randomUUID } from 'node:crypto';
import { AppError, type Logger } from '@jarvis/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sendError } from '../../../backend/src/api/errors';
import { EventStreams } from '../../../backend/src/api/event-stream';
import {
  readInput,
  Router,
  writeAnswer,
  type RouterOptions,
} from '../../../backend/src/api/router';
import { connectRoutes } from '../../../backend/src/api/routes';
import type { Container } from '../../../backend/src/container';
import { storableJson } from '../../../backend/src/core/storable';
import type { FromServer, PageFile, PageRequest, ToServer } from '../messages';

/** Where an answer goes. */
export interface Answer {
  head(status: number, headers: Record<string, string>): void;
  chunk(data: Uint8Array): void;
  end(): void;
  /** The answer stops half-way, as when a connection falls. */
  broken(): void;
}

/** What the router of the server asks to connect. */
interface Route {
  method: string;
  url: string;
  schema: {
    params?: z.ZodType;
    querystring?: z.ZodType;
    body?: z.ZodType;
    response?: { 200: z.ZodType };
  };
  onRequest(request: FastifyRequest): Promise<void>;
  handler(request: FastifyRequest, reply: FastifyReply): Promise<unknown>;
}

const encoder = new TextEncoder();
const isStream = (value: unknown): value is AsyncIterable<string | Uint8Array> =>
  typeof value === 'object' && value !== null && Symbol.asyncIterator in value;

/** The part of the reply of Fastify that the server uses. */
class Reply {
  /** The connection, for whoever has to know that the caller went away. */
  readonly raw = {
    writableFinished: false,
    once: (_event: 'close', listener: () => void) => {
      this.closing.push(listener);
    },
  };
  private readonly closing: (() => void)[] = [];
  private readonly headers: Record<string, string> = {};
  private status = 200;
  private serialize: ((data: unknown) => string) | undefined;
  private sending: Promise<void> | undefined;

  constructor(
    private readonly answer: Answer,
    private readonly gone: AbortSignal,
    private readonly saved: () => Promise<void>,
    private readonly log: Logger,
  ) {
    gone.addEventListener('abort', () => this.close(), { once: true });
  }

  code(status: number): this {
    this.status = status;
    return this;
  }

  header(name: string, value: string | number): this {
    this.headers[name] = String(value);
    return this;
  }

  type(value: string): this {
    return this.header('content-type', value);
  }

  serializer(serialize: (data: unknown) => string): this {
    this.serialize = serialize;
    return this;
  }

  send(data?: unknown): this {
    this.sending ??= this.write(data).finally(() => this.close());
    return this;
  }

  /** Resolves when everything has been sent. */
  async done(): Promise<void> {
    await this.sending;
  }

  private async write(data: unknown): Promise<void> {
    await this.saved();
    if (this.gone.aborted) return;
    if (isStream(data)) {
      await this.stream(data);
      return;
    }
    const body = this.bodyOf(data);
    this.answer.head(this.status, this.headers);
    if (body) this.answer.chunk(body);
    this.raw.writableFinished = true;
    this.answer.end();
  }

  private bodyOf(data: unknown): Uint8Array | null {
    if (data === undefined || data === null) return null;
    if (data instanceof Uint8Array) {
      this.headers['content-type'] ??= 'application/octet-stream';
      return data;
    }
    if (typeof data === 'string' && !this.serialize) {
      this.headers['content-type'] ??= 'text/plain; charset=utf-8';
      return encoder.encode(data);
    }
    const text = (this.serialize ?? JSON.stringify)(data);
    this.headers['content-type'] ??= 'application/json; charset=utf-8';
    return encoder.encode(text);
  }

  private async stream(data: AsyncIterable<string | Uint8Array>): Promise<void> {
    const stop = () => (data as { destroy?: () => void }).destroy?.();
    this.gone.addEventListener('abort', stop, { once: true });
    this.answer.head(this.status, this.headers);
    try {
      for await (const chunk of data) {
        if (this.gone.aborted) return;
        this.answer.chunk(typeof chunk === 'string' ? encoder.encode(chunk) : chunk);
      }
      await this.saved();
      this.raw.writableFinished = true;
      this.answer.end();
    } catch (error) {
      // Stopping the source makes it fail: nobody is waiting for the rest.
      if (this.gone.aborted) return;
      this.log.error({ err: error }, 'answer interrupted');
      this.answer.broken();
    } finally {
      this.gone.removeEventListener('abort', stop);
    }
  }

  private close(): void {
    for (const listener of this.closing.splice(0)) listener();
  }
}

/** The file of a form, read as the server reads those that arrive from the network. */
function fileReader(file: PageFile | null) {
  return async ({ limits }: { limits: { fileSize: number } }) => {
    if (!file) return undefined;
    let tooLarge = () => {};
    let failure: Error | undefined;
    return {
      filename: file.name,
      mimetype: file.type || 'application/octet-stream',
      file: {
        once: (_event: 'limit', listener: () => void) => (tooLarge = listener),
        destroy: (error: Error) => (failure = error),
        async *[Symbol.asyncIterator]() {
          if (file.data.byteLength > limits.fileSize) tooLarge();
          if (failure) throw failure;
          yield Buffer.from(file.data);
        },
      },
    };
  };
}

/** Fixed parts come before variable ones: `/v1/goals/plan` is not the goal called "plan". */
const precedence = (url: string) => url.replace(/:\w+/g, '\uffff');

function queryOf(params: URLSearchParams): Record<string, string | string[]> {
  return Object.fromEntries(
    [...new Set(params.keys())].map((name) => {
      const values = params.getAll(name);
      return [name, values.length > 1 ? values : (values[0] as string)];
    }),
  );
}

/**
 * Answers the requests of the app in place of Fastify, which needs Node. The routes, their checks and
 * their errors are those of the real server.
 */
export class PageServer {
  private readonly routes: { route: Route; pattern: RegExp }[] = [];
  private readonly streams: EventStreams;

  constructor(
    private readonly container: Container,
    /** Nothing is told to the app before this: what it shows will still be there the next time. */
    private readonly saved = async (): Promise<void> => {},
  ) {
    z.config(z.locales.it());
    this.streams = new EventStreams(container.metrics);
    const routes: Route[] = [];
    const router = new Router({
      app: {
        route: (route: unknown) => routes.push(route as Route),
      } as unknown as RouterOptions['app'],
      auth: container.auth,
      computers: container.computers,
      limiter: container.limiter,
      streams: this.streams,
      requestsPerMinute: container.config.rateLimitPerMinute,
    });
    connectRoutes(router, container);
    this.routes = routes
      .sort((a, b) => (precedence(a.url) < precedence(b.url) ? -1 : 1))
      .map((route) => ({
        route,
        pattern: new RegExp(`^${route.url.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`),
      }));
  }

  /** Never fails: problems become answers. */
  async handle(incoming: PageRequest, answer: Answer, gone: AbortSignal): Promise<void> {
    const { logger } = this.container;
    const reply = new Reply(answer, gone, this.saved, logger);
    const request = {
      id: randomUUID(),
      ip: 'pagina',
      headers: incoming.headers,
      auth: null,
      log: logger,
      params: {},
      query: {},
      body: undefined as unknown,
      file: fileReader(incoming.file),
    };
    const asFastify = request as unknown as FastifyRequest;
    try {
      const { pathname, searchParams } = new URL(incoming.url, 'http://pagina');
      const found = this.find(incoming.method, pathname);
      if (!found) throw new AppError('not_found', 'Risorsa non trovata');
      const { route, params } = found;
      const { schema } = route;
      await route.onRequest(asFastify);
      const body = incoming.body === null ? null : parse(incoming.body);
      request.params = check(schema.params, 'params', params);
      request.body = check(schema.body, 'body', body);
      request.query = check(schema.querystring, 'querystring', queryOf(searchParams));
      const result = await route.handler(asFastify, reply as unknown as FastifyReply);
      if (result !== reply) {
        const answerSchema = schema.response?.[200];
        if (answerSchema) reply.serializer((data) => writeAnswer(answerSchema, route.url, data));
        reply.send(result);
      }
      await reply.done();
    } catch (error) {
      const failed = new Reply(answer, gone, this.saved, logger);
      sendError(error, asFastify, failed as unknown as FastifyReply);
      await failed.done();
    }
  }

  close(): void {
    this.streams.closeAll();
  }

  private find(method: string, path: string): { route: Route; params: object } | null {
    for (const { route, pattern } of this.routes) {
      if (route.method !== method) continue;
      const match = pattern.exec(path);
      if (match) return { route, params: decode(match.groups ?? {}) };
    }
    return null;
  }
}

function decode(params: Record<string, string>): Record<string, string> {
  try {
    return Object.fromEntries(
      Object.entries(params).map(([name, value]) => [name, decodeURIComponent(value)]),
    );
  } catch (error) {
    throw new AppError('validation_error', 'Indirizzo non valido', { cause: error });
  }
}

function parse(body: string): unknown {
  try {
    return JSON.parse(storableJson(body));
  } catch (error) {
    throw new AppError('validation_error', 'Richiesta non valida', { cause: error });
  }
}

function check(schema: z.ZodType | undefined, part: string, data: unknown): never {
  if (!schema) return data as never;
  const result = readInput(schema, part, data);
  if ('error' in result) throw result.error;
  return result.value as never;
}

/** Carries the requests of the app to the server, and the answers back. */
export class RequestLine {
  private readonly requests = new Map<number, AbortController>();

  constructor(
    private readonly server: PageServer,
    private readonly post: (message: FromServer, transfer?: Transferable[]) => void,
  ) {}

  async receive(message: Extract<ToServer, { type: `request${string}` }>): Promise<void> {
    const { id } = message;
    if (message.type === 'request.abort') return this.requests.get(id)?.abort();
    const gone = new AbortController();
    this.requests.set(id, gone);
    const answer: Answer = {
      head: (status, headers) => this.post({ type: 'answer.head', id, status, headers }),
      // A copy: what the server sends may be a part of something that it still needs.
      chunk: (data) => {
        const copy = data.slice();
        this.post({ type: 'answer.chunk', id, data: copy }, [copy.buffer]);
      },
      end: () => this.post({ type: 'answer.end', id }),
      broken: () => this.post({ type: 'answer.broken', id }),
    };
    await this.server.handle(message.request, answer, gone.signal);
    this.requests.delete(id);
  }
}
