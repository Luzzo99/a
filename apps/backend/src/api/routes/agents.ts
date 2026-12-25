import { AppError } from '@jarvis/shared';
import { API } from '@jarvis/types';
import type { Container } from '../../container';
import type { Router } from '../router';

/** Agents, their tools and what each tool may do. */
export function agentRoutes(router: Router, container: Container): void {
  const { agents, registry, permissions, integrations, audit } = container;

  router.on(API.listAgents, async ({ user }) => ({
    items: await agents.listInfo(user.id, user.locale),
  }));
  router.on(API.createAgent, ({ user, body }) => agents.create(user.id, body));
  router.on(API.updateAgent, ({ user, params, body }) => agents.update(user.id, params.id, body));
  router.on(API.deleteAgent, ({ user, params }) => agents.delete(user.id, params.id));

  router.on(API.listTools, async ({ user }) => {
    const { rules } = await permissions.snapshot(user.id);
    return {
      items: registry.list().map((tool) => ({
        name: tool.name,
        title: tool.title[user.locale],
        description: tool.description,
        risk: tool.risk,
        scopes: [...tool.scopes],
        rule: rules.get(tool.name) ?? null,
      })),
    };
  });
  router.on(API.setToolRule, async ({ user, params, body, ip }) => {
    const tool = registry.get(params.name);
    if (!tool) throw new AppError('not_found', 'Strumento non trovato');
    if (body.rule === 'always_allow' && tool.risk === 'sensitive') {
      throw new AppError(
        'forbidden',
        'Le operazioni sensibili chiedono sempre conferma: non si possono autorizzare in anticipo',
      );
    }
    await permissions.setRule(user.id, tool.name, body.rule);
    await audit.record({
      userId: user.id,
      actor: 'user',
      action: 'permission.rule_changed',
      target: tool.name,
      metadata: { rule: body.rule },
      ip,
    });
  });

  router.on(API.listPermissions, async ({ user }) => ({
    items: permissions.describe(null, await permissions.snapshot(user.id), user.locale),
  }));
  router.on(API.setPermission, ({ user, params, body }) =>
    integrations.setPermission(user.id, params.scope, body.granted),
  );
}
