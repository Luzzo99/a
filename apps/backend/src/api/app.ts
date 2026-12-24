import { randomUUID } from 'node:crypto';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import { AppError } from '@jarvis/shared';
import Fastify, { LogController, type FastifyInstance } from 'fastify';
import type { Container } from '../container';
import { sendError } from './errors';
import { EventStreams } from './event-stream';
import { Router, useZod } from './router';
import { accountRoutes } from './routes/account';
import { agentRoutes } from './routes/agents';
import { authRoutes } from './routes/auth';
import { chatRoutes } from './routes/chat';
import { documentRoutes } from './routes/documents';
import { goalRoutes } from './routes/goals';
import { integrationRoutes } from './routes/integrations';
import { memoryRoutes } from './routes/memories';
import { notificationRoutes } from './routes/notifications';
import { publicPages, systemRoutes } from './routes/system';
import { voiceRoutes } from './routes/voice';
import { workRoutes } from './routes/work';
import { sendScreen, serveWebApp } from './web-app';

const JSON_LIMIT_BYTES = 256 * 1024;
/** Uploads from a slow mobile network must have the time to finish. */
const REQUEST_TIMEOUT_MS = 180_000;
/** Headers are short: who sends them a letter at a time only wants to keep the server busy. */
const HEADERS_TIMEOUT_MS = 20_000;
/** Longer than the idle time of a reverse proxy, which would otherwise reuse a closed connection. */
const KEEP_ALIVE_MS = 75_000;

const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

export async function createApp(container: Container): Promise<FastifyInstance> {
  const { config, logger, metrics } = container;
  const app = Fastify({
    loggerInstance: logger,
    // The path can contain secrets, such as the address of a webhook: see the hook below.
    logController: new LogController({ disableRequestLogging: true }),
    genReqId: () => randomUUID(),
    trustProxy: config.trustedProxies.length > 0 ? config.trustedProxies : false,
    bodyLimit: JSON_LIMIT_BYTES,
    requestTimeout: REQUEST_TIMEOUT_MS,
    keepAliveTimeout: KEEP_ALIVE_MS,
    http: { headersTimeout: HEADERS_TIMEOUT_MS, connectionsCheckingInterval: 5_000 },
    routerOptions: { maxParamLength: 300 },
    // Addresses that cannot be decoded never reach the error handler.
    frameworkErrors: (_error, request, reply) =>
      sendError(new AppError('validation_error', 'Indirizzo non valido'), request, reply),
  }) as unknown as FastifyInstance;
  const streams = new EventStreams(metrics);

  useZod(app);
  app.setErrorHandler(sendError);
  app.setNotFoundHandler(
    (request, reply) =>
      (config.webDir && sendScreen(request, reply)) ||
      sendError(new AppError('not_found', 'Risorsa non trovata'), request, reply),
  );

  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    },
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  });
  await app.register(cors, {
    origin:
      config.env === 'production' || config.corsOrigins.length > 0
        ? config.corsOrigins
        : LOCAL_ORIGIN,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['authorization', 'content-type'],
    exposedHeaders: ['retry-after', 'x-request-id'],
    maxAge: 86_400,
  });
  await app.register(multipart);

  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id);
    reply.header('cache-control', 'no-store');
  });
  app.addHook('onResponse', async (request, reply) => {
    const route = request.routeOptions.url ?? 'unknown';
    const labels = { method: request.method, route, status: reply.statusCode };
    const streaming = String(reply.getHeader('content-type')).startsWith('text/event-stream');
    if (!streaming) metrics.httpDuration.observe(labels, reply.elapsedTime / 1000);
    request.log.info(
      { ...labels, ms: Math.round(reply.elapsedTime), userId: request.auth?.user.id },
      'request',
    );
  });
  // Open streams would keep the server waiting for ever.
  app.addHook('preClose', async () => streams.closeAll());
  closeUnusedConnections(app);

  const router = new Router({
    app,
    auth: container.auth,
    limiter: container.limiter,
    streams,
    requestsPerMinute: config.rateLimitPerMinute,
  });
  authRoutes(router, container);
  accountRoutes(router, container);
  chatRoutes(router, container);
  memoryRoutes(router, container);
  workRoutes(router, container);
  goalRoutes(router, container);
  agentRoutes(router, container);
  integrationRoutes(router, container);
  documentRoutes(router, container);
  voiceRoutes(router, container);
  notificationRoutes(router, container);
  systemRoutes(router, container);
  await app.register(publicPages(container));
  if (config.webDir) await serveWebApp(app, config.webDir);
  return app;
}

/**
 * When the server stops, Node closes the connections left idle after a request but waits for those
 * never used, which some clients keep ready. This closes them all once the last answer is complete.
 */
function closeUnusedConnections(app: FastifyInstance): void {
  let active = 0;
  let stopping = false;
  const close = () => {
    if (stopping && active === 0) app.server.closeAllConnections();
  };
  app.server.on('request', (_request, response) => {
    active += 1;
    response.once('close', () => {
      active -= 1;
      close();
    });
  });
  app.addHook('preClose', async () => {
    stopping = true;
    // Just after the server has stopped accepting new ones.
    setImmediate(close);
  });
}
