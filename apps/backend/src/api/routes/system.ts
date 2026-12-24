import { timingSafeEqual } from 'node:crypto';
import { AppError } from '@jarvis/shared';
import { API, IdSchema } from '@jarvis/types';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Container } from '../../container';
import { dayOf } from '../../core/time';
import { aborted } from '../event-stream';
import { resetPasswordPage } from '../pages';
import type { Router } from '../router';
import { allowOpener } from '../web-app';

const WEBHOOK_BYTES = 64 * 1024;
const WEBHOOK_LIMIT = { limit: 30, windowSeconds: 60 };

export function systemRoutes(router: Router, container: Container): void {
  const { config, events, audit } = container;

  router.on(API.getCapabilities, async () => ({
    version: config.version,
    ai: config.ai.provider,
    voiceRealtime: container.realtime !== null,
    speech: container.speech !== null,
    webSearch: container.webSearch !== null,
    signUp: await container.auth.acceptsAccounts(),
    passwordReset: container.mailer.available,
    ...config.contacts,
    push: container.push.platforms,
    integrations: container.integrations.available(),
  }));

  router.on(API.getDashboard, async ({ user }) => {
    const { approvals, goals, automations, work, conversations, memoryStore, finance } = container;
    const today = dayOf(container.clock(), user.timezone);
    const [
      pending,
      activeGoals,
      reminders,
      todos,
      recent,
      memories,
      memoryCount,
      summaries,
      usage,
      unreadNotifications,
    ] = await Promise.all([
      approvals.list(user.id, { status: 'pending', limit: 10 }),
      goals.list(user.id, { active: true, limit: 10 }),
      automations.upcoming(user.id, 5),
      work.listTodos(user.id, { status: 'open', limit: 10 }),
      conversations.list(user.id, { limit: 5 }),
      memoryStore.list(user.id, { limit: 5 }),
      memoryStore.count(user.id),
      finance.summaries(user.id, `${today.slice(0, 8)}01`, today),
      container.usage.get(user),
      container.notifications.countUnread(user.id),
    ]);
    return {
      approvals: pending.items,
      goals: activeGoals.items,
      reminders,
      todos: todos.items.slice(0, 10),
      conversations: recent.items,
      memories: memories.items,
      memoryCount,
      finance: summaries[0] ?? null,
      usage,
      unreadNotifications,
    };
  });

  router.stream(API.watchEvents, async ({ user }) => async (send, signal) => {
    const unsubscribe = await events.subscribe(user.id, send);
    await aborted(signal);
    unsubscribe();
  });

  router.on(API.listAudit, ({ user, query }) =>
    audit.list(user.id, { ...query, actionPrefix: query.area && `${query.area}.` }),
  );
}

function sameSecret(received: string, expected: string): boolean {
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const CallbackQuerySchema = z.object({
  state: z.string().min(20).max(200),
  code: z.string().max(2_000).optional(),
  error: z.string().max(200).optional(),
});

/** What browsers, monitoring and other services call: everything outside the contract of the app. */
export function publicPages(container: Container): FastifyPluginAsync {
  const { config, db, kv, limiter, integrations, automations, metrics, jobs } = container;
  const general = { limit: config.rateLimitPerMinute, windowSeconds: 60 };

  return async (app) => {
    app.get('/health/live', async () => ({ status: 'ok' }));
    app.get('/health/ready', async (request, reply) => {
      const outcome = (name: string, check: Promise<unknown>) =>
        check.then(
          () => 'ok' as const,
          (error: unknown) => {
            request.log.error({ err: error, check: name }, 'not ready');
            return 'failed' as const;
          },
        );
      const [database, cache] = await Promise.all([
        outcome('database', db.query('select 1')),
        outcome('cache', kv.ping()),
      ]);
      const ready = database === 'ok' && cache === 'ok';
      return reply
        .code(ready ? 200 : 503)
        .send({ status: ready ? 'ok' : 'failed', checks: { database, cache } });
    });

    app.get('/metrics', async (request, reply) => {
      const token = request.headers.authorization?.replace(/^bearer /i, '') ?? '';
      if (!config.metricsToken || !sameSecret(token, config.metricsToken)) {
        throw new AppError('not_found', 'Risorsa non trovata');
      }
      for (const [queue, count] of Object.entries(await jobs.countWaiting())) {
        metrics.jobsWaiting.set({ queue }, count);
      }
      const { rows } = await db.query<{ last: number }>(
        `select coalesce(extract(epoch from max(created_at)), 0)::float8 as last from backups`,
      );
      metrics.lastBackup.set(rows[0]?.last ?? 0);
      return reply.type(metrics.registry.contentType).send(await metrics.registry.metrics());
    });

    app.get('/reset-password', async (_request, reply) => {
      const { html, policy } = resetPasswordPage(config.appScheme);
      return reply
        .header('content-security-policy', policy)
        .type('text/html; charset=utf-8')
        .send(html);
    });

    app.get('/v1/integrations/google/callback', async (request, reply) => {
      await limiter.consume('address', request.ip, general);
      const query = CallbackQuerySchema.safeParse(request.query);
      if (!query.success) throw new AppError('validation_error', 'Richiesta non valida');
      return allowOpener(reply).redirect(await integrations.googleReturnUrl(query.data));
    });

    await app.register(async (hooks) => {
      // Other services send what they like: the body is only text for the automation.
      hooks.removeAllContentTypeParsers();
      hooks.addContentTypeParser(
        '*',
        { parseAs: 'string', bodyLimit: WEBHOOK_BYTES },
        (_request, body, done) => done(null, body),
      );
      hooks.post<{ Params: { id: string; secret: string } }>(
        '/v1/hooks/:id/:secret',
        async (request, reply) => {
          await limiter.consume('address', request.ip, general);
          const id = IdSchema.safeParse(request.params.id);
          if (!id.success) throw new AppError('not_found', 'Webhook non trovato');
          await limiter.consume('webhook', id.data, WEBHOOK_LIMIT);
          const body = typeof request.body === 'string' ? request.body : '';
          await automations.receiveWebhook(id.data, request.params.secret, body);
          return reply.code(202).send({ status: 'accepted' });
        },
      );
    });
  };
}
