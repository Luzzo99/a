import { API } from '@jarvis/types';
import type { Container } from '../../container';
import type { Router } from '../router';

export function securityRoutes(router: Router, container: Container): void {
  const { auth, secondFactor, lock, permissions, integrations, computers, registry } = container;
  const { siriCommands } = container;

  router.on(API.getSecurity, async ({ user }) => {
    const [factor, passwordKnown, failedSignIns, { rules }, services, linked, siri] =
      await Promise.all([
        secondFactor.stateOf(user.id),
        auth.passwordKnown(user.id),
        auth.failedSignIns(user.id),
        permissions.snapshot(user.id),
        integrations.list(user.id, user.locale),
        computers.list(user.id),
        siriCommands.get(user.id),
      ]);
    const tools = registry.list().map((tool) => rules.get(tool.name));
    return {
      lockedAt: user.locked_at?.toISOString() ?? null,
      secondFactor: factor,
      passwordKnown,
      failedSignIns,
      tools: {
        total: tools.length,
        off: tools.filter((rule) => rule === 'never').length,
        always: tools.filter((rule) => rule === 'always_allow').length,
      },
      services: services
        .filter(({ status, provider }) => status === 'connected' && provider !== 'computer')
        .map(({ name }) => name),
      computers: linked.length,
      siri: siri && { lastUsedAt: siri.lastUsedAt },
    };
  });

  router.on(API.lockJarvis, ({ user, ip }) => lock.lock(user.id, { ip }));
  router.on(API.unlockJarvis, ({ user, body, ip }) => lock.unlock(user, body.password, ip));

  router.on(API.beginSecondFactor, async ({ user, body }) => {
    await auth.confirmPassword(user, body.password);
    return secondFactor.begin(user);
  });
  router.on(API.confirmSecondFactor, async ({ user, body, ip }) => ({
    recoveryCodes: await secondFactor.confirm(user, body.code, { ip }),
  }));
  router.on(API.renewRecoveryCodes, async ({ user, body, ip }) => {
    await auth.confirmPassword(user, body.password);
    return { recoveryCodes: await secondFactor.renewRecoveryCodes(user, body.code, { ip }) };
  });
  router.on(API.removeSecondFactor, async ({ user, body, ip }) => {
    await auth.confirmPassword(user, body.password);
    await secondFactor.remove(user, body.code, { ip });
  });
}
