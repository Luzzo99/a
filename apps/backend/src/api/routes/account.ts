import { Readable } from 'node:stream';
import { API } from '@jarvis/types';
import type { Container } from '../../container';
import { getSettings, toUser, updateProfile, updateSettings } from '../../database/users';
import type { Router } from '../router';

export function accountRoutes(router: Router, container: Container): void {
  const { db, auth, account, usage, audit } = container;

  router.on(API.getMe, async ({ user }) => toUser(user));
  router.on(API.updateMe, async ({ user, body }) => toUser(await updateProfile(db, user.id, body)));
  router.on(API.setAiConsent, async ({ user, body, ip }) =>
    toUser(await account.setAiConsent(user, body.granted, ip)),
  );
  router.on(API.getSettings, ({ user }) => getSettings(db, user.id));
  router.on(API.updateSettings, async ({ user, body, ip }) => {
    const before = await getSettings(db, user.id);
    const settings = await updateSettings(db, user.id, body);
    if (settings.autonomyMode !== before.autonomyMode) {
      await audit.record({
        userId: user.id,
        actor: 'user',
        action: 'settings.autonomy_changed',
        target: settings.autonomyMode,
        ip,
      });
    }
    if (settings.sessionDays !== before.sessionDays) {
      await auth.limitSessions(user.id, settings.sessionDays);
      await audit.record({
        userId: user.id,
        actor: 'user',
        action: 'settings.session_days_changed',
        target: String(settings.sessionDays),
        ip,
      });
    }
    return settings;
  });
  router.on(API.getUsage, ({ user }) => usage.get(user));

  router.on(
    API.exportData,
    async ({ user, reply, ip }) => {
      await audit.record({ userId: user.id, actor: 'user', action: 'account.exported', ip });
      const day = container.clock().toISOString().slice(0, 10);
      reply
        .header('content-type', 'application/json; charset=utf-8')
        .header('content-disposition', `attachment; filename="jarvis-${day}.json"`);
      return Readable.from(account.export(user));
    },
    { limit: { limit: 5, windowSeconds: 3_600 } },
  );
  router.on(API.deleteAccount, ({ user, body }) => account.delete(user, body.password));
}
