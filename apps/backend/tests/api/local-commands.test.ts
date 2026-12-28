import { AppError } from '@jarvis/shared';
import { API } from '@jarvis/types';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { attend } from '../../src/commands';
import type { DataCopy } from '../../src/database/copies';
import type { EmbeddedDatabase } from '../../src/database/embedded';
import type { Keeper } from '../../src/database/keeper';
import { Harness, PASSWORD, type TestUser } from '../support/harness';

/** The rest is in `tests/personal`, with the compiled server. */
describe('what a server with its own data tells its person', () => {
  let server: Harness;
  let mario: TestUser;
  let reason: unknown = null;
  let copies: DataCopy[] = [];
  const copyOfToday = vi.fn(async () => reason);
  const notices = async () =>
    (await mario.api.call(API.listNotifications, { query: {} })).items.map(
      ({ title, body }) => `${title}: ${body}`,
    );

  beforeAll(async () => {
    server = await Harness.start();
    const keeper = {
      copies: { list: async () => copies },
      restored: null,
      copyOfToday,
    } as unknown as Keeper;
    const db = Object.assign(server.db, { tidyUp: async () => undefined });
    attend(keeper, db as unknown as EmbeddedDatabase, server.container, () => undefined);
    await server.container.scheduler.tick();
    // Nobody has an account: there is nothing to keep.
    expect(copyOfToday).not.toHaveBeenCalled();
    mario = await server.signUp({ timezone: 'Europe/Rome' });
  });
  afterAll(() => server.close());

  it('says nothing when the copy has succeeded', async () => {
    await server.container.scheduler.tick();
    expect(copyOfToday).toHaveBeenCalledTimes(1);
    expect(await notices()).toEqual([]);
  });

  it('says why it has not, once a day, and which is the last good one', async () => {
    reason = new AppError('conflict', "Sul disco non c'è abbastanza spazio");
    await server.container.scheduler.tick();
    await server.container.scheduler.tick();
    expect(await notices()).toEqual([
      "La copia dei dati non è riuscita: Sul disco non c'è abbastanza spazio. Non ce ne sono altre.",
    ]);
    server.clock.advance(86_400_000);
    // The access lasts less than a day.
    const session = await server.client(null).call(API.login, {
      body: {
        email: mario.user.email,
        password: PASSWORD,
        device: { name: 'Prova', platform: 'web' },
      },
    });
    mario = server.asUser(session);
    copies = [{ path: '/copie/ieri', at: new Date('2026-12-27T20:30:00Z'), bytes: 1 }];
    reason = new Error('invalid page in block 3 of relation "messages"');
    await server.container.scheduler.tick();
    expect((await notices())[0]).toBe(
      "La copia dei dati non è riuscita: Una parte dei dati non si legge o non si scrive: il disco potrebbe avere un problema. L'ultima buona: domenica 27 dicembre, 21:30.",
    );
  });
});
