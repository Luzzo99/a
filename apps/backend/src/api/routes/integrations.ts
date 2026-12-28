import { API } from '@jarvis/types';
import type { Container } from '../../container';
import type { Router } from '../router';

/** These calls reach addresses chosen by the user. */
const CONNECT_LIMIT = { limit: 20, windowSeconds: 600 };

export function integrationRoutes(
  router: Router,
  { db, integrations, computers }: Container,
): void {
  router.on(API.listIntegrations, async ({ user }) => ({
    items: await integrations.list(user.id, user.locale),
  }));
  router.on(API.startGoogle, async ({ user, body }) => ({
    authorizeUrl: await integrations.startGoogle(user.id, body),
  }));
  router.on(API.completeGoogle, ({ user, body }) => integrations.completeGoogle(user.id, body), {
    limit: CONNECT_LIMIT,
  });
  router.on(
    API.connectHomeAssistant,
    ({ user, body }) => integrations.connectHomeAssistant(user.id, body),
    { limit: CONNECT_LIMIT },
  );
  router.on(API.connectHttpApi, ({ user, body }) => integrations.connectHttpApi(user.id, body), {
    limit: CONNECT_LIMIT,
  });
  router.on(API.connectDevice, async ({ user, sessionId, body }) => {
    const { rows } = await db.query<{ device_name: string }>(
      'select device_name from sessions where id = $1',
      [sessionId],
    );
    await integrations.connectDevice(user.id, rows[0]?.device_name ?? '', body.scopes);
  });
  router.on(API.disconnectIntegration, ({ user, params: { provider } }) =>
    provider === 'computer'
      ? computers.removeAll(user.id)
      : integrations.disconnect(user.id, provider),
  );
}
