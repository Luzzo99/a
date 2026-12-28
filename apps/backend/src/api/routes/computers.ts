import { API } from '@jarvis/types';
import type { Container } from '../../container';
import type { Router } from '../router';

/** Codes are short, because they are typed by hand: whoever tries them has few attempts. */
const LINK_LIMIT = { limit: 10, windowSeconds: 600 };
const CODE_LIMIT = { limit: 20, windowSeconds: 3_600 };
/** The text of a file, and what a task has written since the last time. */
const COMPUTER_BODY = 4 * 1024 * 1024;

/** The computers as the app sees them, and what the computers themselves call. */
export function computerRoutes(router: Router, { computers, computerTasks }: Container): void {
  router.on(API.listComputers, async ({ user }) => ({ items: await computers.list(user.id) }));
  router.on(API.createComputerCode, ({ user }) => computers.createCode(user.id), {
    limit: CODE_LIMIT,
  });
  router.on(API.renameComputer, ({ user, params, body }) =>
    computers.rename(user.id, params.id, body.name),
  );
  router.on(API.removeComputer, async ({ user, params }) => {
    await computers.remove(user.id, params.id);
  });
  router.on(API.stopComputers, async ({ user }) => ({
    stopped: await computerTasks.stopAll(user.id),
  }));
  router.on(API.listComputerTasks, ({ user, query }) => computerTasks.list(user.id, query));
  router.stream(API.watchComputerTask, async ({ user, params, query }) => {
    await computerTasks.get(user.id, params.id);
    return (send, signal) =>
      computerTasks.watch(user.id, params.id, send, { live: query.live, signal });
  });
  router.on(API.stopComputerTask, async ({ user, params }) => {
    await computerTasks.stop(user.id, params.id);
  });
  router.on(API.undoComputerTask, ({ user, params }) => computerTasks.undo(user.id, params.id));

  router.on(API.linkComputer, ({ body, ip }) => computers.link(body, ip), { limit: LINK_LIMIT });
  router.on(API.unlinkComputer, async ({ computer }) => {
    await computers.remove(computer.user_id, computer.id, 'computer');
  });
  router.stream(
    API.followCommands,
    async ({ computer, body }) =>
      (send, signal) =>
        computers.follow(computer, body.profile, send, signal, () =>
          computerTasks.reconcile(computer, body.running, send),
        ),
  );
  router.on(API.confirmPresence, async ({ computer, body }) => ({
    connected: await computers.confirmPresence(computer, body.profile),
  }));
  router.on(
    API.answerRequest,
    ({ computer, params, body }) => computers.reply(computer, params.id, body),
    { bodyLimit: COMPUTER_BODY },
  );
  router.on(
    API.reportTask,
    ({ computer, params, body }) => computerTasks.report(computer, params.id, body),
    { bodyLimit: COMPUTER_BODY },
  );
}
