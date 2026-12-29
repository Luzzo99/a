import { timingSafeEqual } from 'node:crypto';
import { AppError } from '@jarvis/shared';
import { IdSchema } from '@jarvis/types';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Container } from '../../container';
import { resetPasswordPage } from '../pages';
import { allowOpener } from '../web-app';
import { siriDoor } from './siri';

const WEBHOOK_BYTES = 64 * 1024;
const WEBHOOK_LIMIT = { limit: 30, windowSeconds: 60 };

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

    if (container.siriCommands.offered) await app.register(siriDoor(container));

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
