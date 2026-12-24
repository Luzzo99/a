import { API } from '@jarvis/types';
import type { Container } from '../../container';
import type { Router } from '../router';

/** Notifications, push registration and requests addressed to the phone. */
export function notificationRoutes(router: Router, container: Container): void {
  const { notifications, push, device } = container;

  router.on(API.listNotifications, async ({ user, query }) => {
    const [page, unread] = await Promise.all([
      notifications.list(user.id, query),
      notifications.countUnread(user.id),
    ]);
    return { ...page, unread };
  });
  router.on(API.readNotifications, ({ user, body }) => notifications.markRead(user.id, body.id));

  router.on(API.registerPushDevice, ({ user, sessionId, body }) =>
    push.register(user.id, sessionId, body),
  );
  router.on(API.unregisterPushDevice, ({ sessionId }) => push.unregister(sessionId));

  router.on(API.listDeviceCommands, async ({ user }) => ({ items: await device.pending(user.id) }));
  router.on(API.completeDeviceCommand, ({ user, params, body }) =>
    device.resolve(user.id, params.id, body),
  );
}
