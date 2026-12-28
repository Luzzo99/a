import { API } from '@jarvis/types';
import type { Container } from '../../container';
import { dayOf } from '../../core/time';
import { aborted } from '../event-stream';
import type { Router } from '../router';

export function systemRoutes(router: Router, container: Container): void {
  const { config, events, audit } = container;

  router.on(API.getCapabilities, async () => ({
    version: config.version,
    ai: config.ai.provider,
    standalone: config.standalone,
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
    send({ type: 'connected' });
    await aborted(signal);
    unsubscribe();
  });

  router.on(API.listAudit, ({ user, query }) =>
    audit.list(user.id, { ...query, actionPrefix: query.area && `${query.area}.` }),
  );
}
