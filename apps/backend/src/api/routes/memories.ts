import { AppError } from '@jarvis/shared';
import { API } from '@jarvis/types';
import type { Container } from '../../container';
import { toMemory } from '../../memory/pg-memory-store';
import type { Router } from '../router';

/** Each of these calls costs an embedding. */
const LIMIT = { limit: 60, windowSeconds: 60 };

export function memoryRoutes(router: Router, container: Container): void {
  const { memory, memoryStore, work, usage, audit } = container;

  router.on(API.listMemories, async ({ user, query }) => {
    const [page, total] = await Promise.all([
      memoryStore.list(user.id, { ...query, kinds: query.kind && [query.kind] }),
      memoryStore.count(user.id),
    ]);
    return { ...page, total };
  });
  router.on(
    API.searchMemories,
    async ({ user, query }) => {
      usage.assertConsent(user);
      const found = await memory.recall(user.id, query.q, { limit: query.limit });
      return { items: found.map(({ memory: item, score }) => ({ memory: toMemory(item), score })) };
    },
    { limit: LIMIT },
  );
  router.on(
    API.createMemory,
    async ({ user, body }) => {
      usage.assertConsent(user);
      await work.assertProject(user.id, body.projectId);
      const { memory: saved } = await memory.remember({
        ...body,
        userId: user.id,
        source: 'user',
        conversationId: null,
      });
      return toMemory(saved);
    },
    { limit: LIMIT },
  );
  router.on(API.getMemory, async ({ user, params }) => {
    const found = await memoryStore.get(user.id, params.id);
    if (!found) throw new AppError('not_found', 'Ricordo non trovato');
    return toMemory(found);
  });
  router.on(
    API.updateMemory,
    async ({ user, params, body }) => {
      if (body.content !== undefined) usage.assertConsent(user);
      await work.assertProject(user.id, body.projectId);
      const saved = await memory.revise(user.id, params.id, body);
      if (!saved) throw new AppError('not_found', 'Ricordo non trovato');
      return toMemory(saved);
    },
    { limit: LIMIT },
  );
  router.on(API.deleteMemory, async ({ user, params }) => {
    if (!(await memoryStore.delete(user.id, params.id))) {
      throw new AppError('not_found', 'Ricordo non trovato');
    }
  });
  router.on(API.deleteAllMemories, async ({ user, ip }) => {
    const count = await memoryStore.deleteAll(user.id);
    await audit.record({
      userId: user.id,
      actor: 'user',
      action: 'memory.deleted_all',
      metadata: { count },
      ip,
    });
    return { count };
  });
}
