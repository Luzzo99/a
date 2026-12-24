import { API } from '@jarvis/types';
import type { Container } from '../../container';
import type { Router } from '../router';

export function authRoutes(router: Router, { auth }: Container): void {
  router.on(API.register, ({ body, ip }) => auth.register(body, { ip }));
  router.on(API.login, ({ body, ip }) => auth.login(body, { ip }));
  router.on(API.refresh, ({ body, ip }) => auth.refresh(body.refreshToken, { ip }));
  router.on(API.forgotPassword, ({ body, ip }) => auth.requestPasswordReset(body.email, { ip }));
  router.on(API.resetPassword, ({ body, ip }) =>
    auth.resetPassword(body.token, body.password, { ip }),
  );
  router.on(API.logout, ({ user, sessionId, ip }) =>
    auth.revokeSession(user.id, sessionId, { ip }),
  );
  router.on(API.changePassword, ({ body, ip, ...session }) =>
    auth.changePassword(session, body.currentPassword, body.newPassword, { ip }),
  );
  router.on(API.listSessions, async ({ user, sessionId }) => ({
    items: await auth.listSessions(user.id, sessionId),
  }));
  router.on(API.revokeSession, ({ params, user, ip }) =>
    auth.revokeSession(user.id, params.id, { ip }),
  );
  router.on(API.revokeOtherSessions, async ({ ip, ...session }) => ({
    count: await auth.revokeOtherSessions(session, { ip }),
  }));
}
