import { AppError } from '@jarvis/shared';
import type { Endpoint, EndpointEvent, EndpointOutput, EndpointResponse } from '@jarvis/types';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthContext, AuthService } from '../security/auth-service';
import type { RateLimit, RateLimiter } from '../security/rate-limiter';
import { invalidInput } from './errors';
import type { EventStreams } from './event-stream';

declare module 'fastify' {
  interface FastifyRequest {
    /** Null on public endpoints. */
    auth: AuthContext | null;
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
type CallOf<E extends Endpoint> = E extends { public: true } ? Call<E> : SecuredCall<E>;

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
}

type Watch<E extends Endpoint> = (
  send: (event: EndpointEvent<E>) => void,
  signal: AbortSignal,
) => Promise<void>;

export interface RouterOptions {
  app: FastifyInstance;
  auth: AuthService;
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

/** Connects the endpoints of the contract to their implementation. */
export class Router {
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
      onRequest: (request) => this.admit(endpoint, request, options),
      handler: async (request, reply) => {
        const result = await handler(callOf(request, reply) as never);
        if (endpoint.response || endpoint.binary) return result;
        return reply.code(204).send();
      },
    });
  }

  /** An endpoint that answers with a stream. Errors raised before it starts are normal answers. */
  stream<const E extends Endpoint>(
    endpoint: E,
    handler: (call: SecuredCall<E>) => Promise<Watch<E>>,
    options: RouteOptions = {},
  ): void {
    const { app, auth, streams } = this.options;
    app.route({
      method: endpoint.method,
      url: endpoint.path,
      schema: schemaOf(endpoint),
      onRequest: (request) => this.admit(endpoint, request, options),
      handler: async (request, reply) => {
        const watch = await handler(callOf(request, reply) as never);
        const { sessionId } = request.auth as AuthContext;
        return streams.open(request, reply, watch as never, {
          check: () => auth.authenticate(bearerToken(request)),
          onClosed: (callback) => auth.onSessionClosed(sessionId, callback),
        });
      },
    });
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
    const { auth, limiter, requestsPerMinute } = this.options;
    const general = { limit: requestsPerMinute, windowSeconds: 60 };
    if (endpoint.public) {
      await limiter.consume('address', request.ip, general);
      if (limit) await limiter.consume(endpoint.path, request.ip, limit);
      return;
    }
    let context: AuthContext;
    try {
      context = await auth.authenticate(bearerToken(request));
      request.auth = context;
    } catch (error) {
      await limiter.consume('address', request.ip, general);
      throw error;
    }
    await limiter.consume('user', context.user.id, general);
    if (limit) await limiter.consume(endpoint.path, context.user.id, limit);
  }
}

function schemaOf(endpoint: Endpoint) {
  return {
    ...(endpoint.params ? { params: endpoint.params } : {}),
    ...(endpoint.query ? { querystring: endpoint.query } : {}),
    ...(endpoint.body ? { body: endpoint.body } : {}),
    ...(endpoint.response ? { response: { 200: endpoint.response } } : {}),
  };
}

function callOf(request: FastifyRequest, reply: FastifyReply): Call<Endpoint> {
  const controller = new AbortController();
  reply.raw.once('close', () => {
    if (!reply.raw.writableFinished) controller.abort();
  });
  return {
    ...request.auth,
    params: request.params as never,
    query: request.query as never,
    body: request.body as never,
    ip: request.ip,
    signal: controller.signal,
    reply,
    file: async (maxBytes) => {
      const part = await request.file({ limits: { fileSize: maxBytes, files: 1, fields: 5 } });
      if (!part) throw new AppError('validation_error', 'Serve un file');
      return {
        name: part.filename || 'file',
        mimeType: part.mimetype,
        data: await part.toBuffer(),
      };
    },
  };
}

/** Makes Fastify use the Zod schemas of the contract, in both directions. */
export function useZod(app: FastifyInstance): void {
  z.config(z.locales.it());
  app.decorateRequest('auth', null);
  app.setValidatorCompiler<z.ZodType>(({ schema }) => (data) => {
    const result = schema.safeParse(data);
    return result.success ? { value: result.data } : { error: invalidInput(result.error) };
  });
  // Answers go through the contract too: a field that is not in it never leaves the server.
  app.setSerializerCompiler<z.ZodType>(({ schema, url }) => (data) => {
    const result = schema.safeParse(data);
    if (result.success) return JSON.stringify(result.data);
    throw new Error(`Answer of ${url} not valid: ${z.prettifyError(result.error)}`);
  });
}
