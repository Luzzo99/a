import { API } from '@jarvis/types';
import type { Container } from '../../container';
import { toConversation } from '../../database/conversations';
import type { Router } from '../router';

const SEND_LIMIT = { limit: 30, windowSeconds: 60 };
const REPORT_LIMIT = { limit: 20, windowSeconds: 3_600 };

export function chatRoutes(router: Router, container: Container): void {
  const { chat, conversations, work, approvals, runs, reports } = container;

  router.on(API.listConversations, ({ user, query }) => conversations.list(user.id, query));
  router.on(API.createConversation, ({ user, body }) => chat.createConversation(user.id, body));
  router.on(API.getConversation, async ({ user, params }) =>
    toConversation(await conversations.get(user.id, params.id)),
  );
  router.on(API.updateConversation, async ({ user, params, body }) => {
    await work.assertProject(user.id, body.projectId);
    return toConversation(await conversations.update(user.id, params.id, body));
  });
  router.on(API.deleteConversation, ({ user, params }) =>
    chat.deleteConversation(user.id, params.id),
  );
  router.on(API.listMessages, ({ user, params, query }) =>
    conversations.listMessages(user.id, params.id, query),
  );
  router.on(API.searchMessages, async ({ user, query }) => ({
    items: (await conversations.search(user.id, query.q, query.limit)).results,
  }));

  router.stream(
    API.sendMessage,
    async ({ user, params, query: { live }, body }) => {
      const { run, userMessage } = await chat.send(user, params.id, body);
      return async (send, signal) => {
        send({ type: 'run.started', runId: run.id, agentId: run.agent_id, userMessage });
        await chat.watch(user.id, run.id, send, { live, signal });
      };
    },
    { limit: SEND_LIMIT },
  );
  router.stream(
    API.retryRun,
    async ({ user, params, query: { live } }) => {
      const run = await chat.retry(user, params.id);
      return async (send, signal) => {
        send({ type: 'run.started', runId: run.id, agentId: run.agent_id, userMessage: null });
        await chat.watch(user.id, run.id, send, { live, signal });
      };
    },
    { limit: SEND_LIMIT },
  );
  router.stream(API.watchRun, async ({ user, params, query: { live } }) => {
    await chat.getRun(user.id, params.id);
    return (send, signal) => chat.watch(user.id, params.id, send, { live, signal });
  });
  router.on(API.cancelRun, ({ user, params }) => chat.cancel(user.id, params.id));
  router.on(API.getActiveRun, async ({ user, params }) => {
    await conversations.get(user.id, params.id);
    const run = await runs.findActive(params.id);
    return { run: run && { id: run.id, status: run.status } };
  });

  router.on(API.createReport, ({ user, body }) => reports.create(user.id, body), {
    limit: REPORT_LIMIT,
  });

  router.on(API.listApprovals, ({ user, query }) => approvals.list(user.id, query));
  router.on(API.decideApproval, ({ user, params, body, ip }) =>
    approvals.decide(user.id, params.id, body, ip),
  );
}
