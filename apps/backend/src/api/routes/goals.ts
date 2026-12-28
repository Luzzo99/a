import { API } from '@jarvis/types';
import type { Container } from '../../container';
import type { Router } from '../router';

const START_LIMIT = { limit: 20, windowSeconds: 3_600 };

/** Goals and automations. */
export function goalRoutes(router: Router, { goals, automations, agenda, usage }: Container): void {
  router.on(API.listGoals, ({ user, query }) => goals.list(user.id, query));
  router.on(
    API.createGoal,
    async ({ user, body }) => {
      await usage.assertTokens(user);
      return goals.create(user, body);
    },
    { limit: START_LIMIT },
  );
  router.on(API.getGoal, ({ user, params }) => goals.get(user.id, params.id));
  router.on(API.decidePlan, async ({ user, params, body }) => {
    await goals.decidePlan(user.id, params.id, body.decision);
    return goals.get(user.id, params.id);
  });
  router.on(API.cancelGoal, async ({ user, params }) => {
    await goals.cancel(user.id, params.id);
    return goals.get(user.id, params.id);
  });
  router.on(
    API.resumeGoal,
    async ({ user, params }) => {
      await usage.assertTokens(user);
      await goals.resume(user.id, params.id);
      return goals.get(user.id, params.id);
    },
    { limit: START_LIMIT },
  );

  router.on(API.listAutomations, async ({ user }) => ({ items: await automations.list(user.id) }));
  router.on(API.listUpcomingReminders, async ({ user }) => ({
    items: await agenda.upcomingReminders(user),
  }));
  router.on(API.createAutomation, ({ user, body }) => automations.create(user.id, body));
  router.on(API.updateAutomation, ({ user, params, body }) =>
    automations.update(user.id, params.id, body),
  );
  router.on(API.deleteAutomation, ({ user, params }) => automations.delete(user.id, params.id));
  router.on(API.listAutomationRuns, ({ user, params, query }) =>
    automations.listRuns(user.id, params.id, query),
  );
  router.on(API.runAutomation, ({ user, params }) => automations.runNow(user.id, params.id), {
    limit: START_LIMIT,
  });
  router.on(API.rotateWebhook, ({ user, params }) => automations.rotateWebhook(user.id, params.id));
}
