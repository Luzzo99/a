import { API } from '@jarvis/types';
import type { Container } from '../../container';
import { dayOf } from '../../core/time';
import { aborted } from '../event-stream';
import type { Router } from '../router';

export function systemRoutes(router: Router, container: Container): void {
  const { config, events, audit, activities } = container;

  router.on(API.getCapabilities, async () => ({
    version: config.version,
    ai: config.ai.provider,
    standalone: config.standalone,
    voiceRealtime: container.realtime !== null,
    speech: container.speech !== null,
    naturalVoice: container.naturalVoice?.state ?? null,
    ears: container.ears?.state ?? null,
    webSearch: container.webSearch !== null,
    siri: container.siriCommands.offered,
    images: container.images.visible,
    signUp: await container.auth.acceptsAccounts(),
    passwordReset: container.mailer.available,
    ...config.contacts,
    push: container.push.platforms,
    integrations: container.integrations.available(),
  }));

  router.on(API.getDashboard, async ({ user }) => {
    const { approvals, automations, work, conversations, memoryStore, finance } = container;
    const today = dayOf(container.clock(), user.timezone);
    const [
      pending,
      active,
      history,
      projects,
      reminders,
      todos,
      recent,
      memories,
      memoryCount,
      rules,
      agents,
      summaries,
      usage,
      unreadNotifications,
    ] = await Promise.all([
      approvals.list(user.id, { status: 'pending', limit: 10 }),
      activities.active(user.id),
      activities.finished(user.id, { limit: 5 }),
      work.listProjects(user.id),
      automations.upcoming(user.id, 5),
      work.listTodos(user.id, { status: 'open', limit: 10 }),
      conversations.list(user.id, { limit: 5 }),
      memoryStore.list(user.id, { limit: 5 }),
      memoryStore.count(user.id),
      container.permissions.snapshot(user.id).then((snapshot) => snapshot.rules),
      container.agents.list(user.id),
      finance.summaries(user.id, `${today.slice(0, 8)}01`, today),
      container.usage.get(user),
      container.notifications.countUnread(user.id),
    ]);
    return {
      lockedAt: user.locked_at?.toISOString() ?? null,
      approvals: pending.items,
      activities: active,
      history: history.items,
      projects: projects.filter((project) => project.status === 'active').slice(0, 4),
      reminders,
      todos: todos.items.slice(0, 10),
      conversations: recent.items,
      memories: memories.items,
      memoryCount,
      toolCount: container.registry.list().filter((tool) => rules.get(tool.name) !== 'never')
        .length,
      agentCount: agents.length,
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

  router.on(API.listActivities, ({ user, query }) => activities.finished(user.id, query));
  router.on(API.stopActivities, async ({ user }) => ({
    stopped: await activities.stopAll(user.id),
  }));

  router.on(API.listAudit, ({ user, query }) =>
    audit.list(user.id, { ...query, actionPrefix: query.area && `${query.area}.` }),
  );
}
