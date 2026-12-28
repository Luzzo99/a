import { AppError, isAppError } from '@jarvis/shared';
import type { Endpoint, EndpointEvent, EndpointOutput, EndpointResponse } from '@jarvis/types';
// Adds `file` to the requests.
import type {} from '@fastify/multipart';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthContext, AuthService } from '../security/auth-service';
import { storableJson, storableText } from '../core/storable';
import type { RateLimit, RateLimiter } from '../security/rate-limiter';
import type { ComputerRow, ComputerService } from '../tools/computers/computer-service';
import { invalidInput } from './errors';
import type { EventStreams, StreamGuard } from './event-stream';

declare module 'fastify' {
  interface FastifyRequest {
    /** Null on public endpoints and on those of the computers. */
    auth: AuthContext | null;
    /** The linked computer that is calling, on its own endpoints. */
    computer: ComputerRow | null;
  }
}

export interface UploadedFile {
  name: string;
  mimeType: string;
  data: Buffer;
}

export interface Call<E extends Endpoint> {
  params: EndpointOutput<E, 'params'>;
  query: EndpointOutput<E, 'query'>;
  body: EndpointOutput<E, 'body'>;
  /** Address of the caller, for limits and for the audit log. */
  ip: string;
  /** Aborted when the caller goes away before the answer is ready. */
  signal: AbortSignal;
  reply: FastifyReply;
  /** Reads the file of an endpoint declared with `upload`. */
  file: (maxBytes: number) => Promise<UploadedFile>;
}
export type SecuredCall<E extends Endpoint> = Call<E> & AuthContext;
type CallOf<E extends Endpoint> = E extends { public: true }
  ? Call<E>
  : E extends { computer: true }
    ? Call<E> & { computer: ComputerRow }
    : SecuredCall<E>;

type Result<E extends Endpoint> =
  EndpointResponse<E> extends undefined
    ? E extends { binary: true }
      ? unknown
      : void
    : E extends { response: z.ZodType }
      ? z.input<E['response']>
      : never;

interface RouteOptions {
  /** Stricter than the general limit, for what costs money or can be abused. */
  limit?: RateLimit;
  /** How long the body may be, when it is more than a request of the app needs. */
  bodyLimit?: number;
}

type Watch<E extends Endpoint> = (
  send: (event: EndpointEvent<E>) => void,
  signal: AbortSignal,
) => Promise<void>;

export interface RouterOptions {
  app: Pick<FastifyInstance, 'route'>;
  auth: AuthService;
  computers: ComputerService;
  limiter: RateLimiter;
  streams: EventStreams;
  requestsPerMinute: number;
}

function bearerToken(request: FastifyRequest): string {
  const [scheme, token] = (request.headers.authorization ?? '').split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) {
    throw new AppError('unauthenticated', "Serve l'accesso");
  }
  return token;
}

/** A computer tells every second what each of its tasks is writing. */
const COMPUTER_REQUESTS_FACTOR = 5;
/** Files stay in memory until they are complete. The app sends one at a time. */
const UPLOADS_AT_ONCE = 3;

/** Connects the endpoints of the contract to their implementation. */
export class Router {
  /** How many files each person is sending. */
  private readonly uploads = new Map<string, number>();

  constructor(private readonly options: RouterOptions) {}

  /** An endpoint that answers once. */
  on<const E extends Endpoint>(
    endpoint: E,
    handler: (call: CallOf<E>) => Promise<Result<E>>,
    options: RouteOptions = {},
  ): void {
    this.options.app.route({
      method: endpoint.method,
      url: endpoint.path,
      schema: schemaOf(endpoint),
      ...(options.bodyLimit ? { bodyLimit: options.bodyLimit } : {}),
      onRequest: (request) => this.admit(endpoint, request, options),
      handler: async (request, reply) => {
        const result = await handler(this.callOf(request, reply) as never);
        if (endpoint.response || endpoint.binary) return result;
        return reply.code(204).send();
      },
    });
  }

  /** An endpoint that answers with a stream. Errors raised before it starts are normal answers. */
  stream<const E extends Endpoint>(
    endpoint: E,
    handler: (call: CallOf<E>) => Promise<Watch<E>>,
    options: RouteOptions = {},
  ): void {
    const { app, streams } = this.options;
    app.route({
      method: endpoint.method,
      url: endpoint.path,
      schema: schemaOf(endpoint),
      onRequest: (request) => this.admit(endpoint, request, options),
      handler: async (request, reply) => {
        const watch = await handler(this.callOf(request, reply) as never);
        return streams.open(request, reply, watch as never, this.guardOf(request));
      },
    });
  }

  private guardOf(request: FastifyRequest): StreamGuard {
    const { auth, computers } = this.options;
    if (request.computer) {
      const { id } = request.computer;
      return {
        owner: id,
        check: () => computers.authenticate(bearerToken(request)),
        onClosed: (callback) => computers.onRemoved(id, callback),
      };
    }
    const { user, sessionId } = request.auth as AuthContext;
    return {
      owner: user.id,
      check: () => auth.authenticate(bearerToken(request)),
      onClosed: (callback) => auth.onSessionClosed(sessionId, callback),
    };
  }

  private callOf(request: FastifyRequest, reply: FastifyReply): Call<Endpoint> {
    const controller = new AbortController();
    reply.raw.once('close', () => {
      if (!reply.raw.writableFinished) controller.abort();
    });
    return {
      ...request.auth,
      ...(request.computer ? { computer: request.computer } : {}),
      params: request.params as never,
      query: request.query as never,
      body: request.body as never,
      ip: request.ip,
      signal: controller.signal,
      reply,
      file: (maxBytes) => this.receiveFile(request, maxBytes),
    };
  }

  private async receiveFile(request: FastifyRequest, maxBytes: number): Promise<UploadedFile> {
    const owner = request.auth?.user.id ?? request.ip;
    const others = this.uploads.get(owner) ?? 0;
    if (others >= UPLOADS_AT_ONCE) {
      throw new AppError('rate_limited', 'Aspetta che finiscano gli altri caricamenti');
    }
    this.uploads.set(owner, others + 1);
    try {
      return await readFile(request, maxBytes);
    } finally {
      const left = (this.uploads.get(owner) ?? 1) - 1;
      if (left > 0) this.uploads.set(owner, left);
      else this.uploads.delete(owner);
    }
  }

  /**
   * Recognises the caller and counts the request, before its body is read. Failed attempts count
   * for the address.
   */
  private async admit(
    endpoint: Endpoint,
    request: FastifyRequest,
    { limit }: RouteOptions,
  ): Promise<void> {
    const { auth, computers, limiter, requestsPerMinute } = this.options;
    const general = { limit: requestsPerMinute, windowSeconds: 60 };
    if (endpoint.public) {
      await limiter.consume('address', request.ip, general);
      if (limit) await limiter.consume(endpoint.path, request.ip, limit);
      return;
    }
    try {
      const token = bearerToken(request);
      if (endpoint.computer) request.computer = await computers.authenticate(token);
      else request.auth = await auth.authenticate(token);
    } catch (error) {
      await limiter.consume('address', request.ip, general);
      throw error;
    }
    if (request.computer) {
      const busy = { ...general, limit: requestsPerMinute * COMPUTER_REQUESTS_FACTOR };
      await limiter.consume('computer', request.computer.id, busy);
      return;
    }
    const { user } = request.auth as AuthContext;
    await limiter.consume('user', user.id, general);
    if (limit) await limiter.consume(endpoint.path, user.id, limit);
  }
}

/** The parameters of an address: each one is a text, or a list of them. */
function storableFields(fields: Record<string, string | string[]>) {
  return Object.fromEntries(
    Object.entries(fields).map(([name, value]) => [
      name,
      Array.isArray(value) ? value.map(storableText) : storableText(value),
    ]),
  );
}

function schemaOf(endpoint: Endpoint) {
  return {
    ...(endpoint.params ? { params: endpoint.params } : {}),
    ...(endpoint.query ? { querystring: endpoint.query } : {}),
    ...(endpoint.body ? { body: endpoint.body } : {}),
    ...(endpoint.response ? { response: { 200: endpoint.response } } : {}),
  };
}

/** What surrounds the file in a form. */
const FORM_BYTES = 64 * 1024;

async function readFile(request: FastifyRequest, maxBytes: number): Promise<UploadedFile> {
  const tooLarge = () => new AppError('payload_too_large', 'Il file è troppo grande');
  if (Number(request.headers['content-length']) > maxBytes + FORM_BYTES) throw tooLarge();
  try {
    const part = await request.file({ limits: { fileSize: maxBytes, files: 1, fields: 5 } });
    if (!part) throw new AppError('validation_error', 'Serve un file');
    const chunks: Buffer[] = [];
    // The library would wait for the end of the file, which may never come.
    part.file.once('limit', () => part.file.destroy(tooLarge()));
    for await (const chunk of part.file) chunks.push(chunk as Buffer);
    const data = Buffer.concat(chunks);
    return { name: part.filename || 'file', mimeType: part.mimetype, data };
  } catch (error) {
    // Only the errors of Fastify have a status: the others come from a form cut or badly written.
    if (isAppError(error) || (error as { statusCode?: number }).statusCode) throw error;
    throw new AppError('validation_error', 'Il file non è arrivato intero. Riprova.', {
      cause: error,
    });
  }
}

/**
 * Checks a part of a request. What cannot be stored is removed before: a title made of nothing else
 * must not pass. The body has already lost it, when it was still a text.
 */
export function readInput(
  schema: z.ZodType,
  part: string | undefined,
  data: unknown,
): { value: unknown } | { error: AppError } {
  const result = schema.safeParse(
    part === 'body' ? data : storableFields(data as Record<string, string | string[]>),
  );
  return result.success ? { value: result.data } : { error: invalidInput(result.error) };
}

/** Answers go through the contract too: a field that is not in it never leaves the server. */
export function writeAnswer(schema: z.ZodType, url: string, data: unknown): string {
  const result = schema.safeParse(data);
  if (result.success) return JSON.stringify(result.data);
  throw new Error(`Answer of ${url} not valid: ${z.prettifyError(result.error)}`);
}

/** Makes Fastify use the Zod schemas of the contract, in both directions. */
export function useZod(app: FastifyInstance): void {
  z.config(z.locales.it());
  app.decorateRequest('auth', null);
  app.decorateRequest('computer', null);
  const parseJson = app.getDefaultJsonParser('error', 'error');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) =>
    parseJson(request, storableJson(body as string), done),
  );
  app.setValidatorCompiler<z.ZodType>(
    ({ schema, httpPart }) =>
      (data: unknown) =>
        readInput(schema, httpPart, data),
  );
  app.setSerializerCompiler<z.ZodType>(
    ({ schema, url }) =>
      (data) =>
        writeAnswer(schema, url, data),
  );
}
