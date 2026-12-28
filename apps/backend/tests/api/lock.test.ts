import { API, type UserEvent } from '@jarvis/types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { jarvisIsLocked } from '../../src/security/lock';
import { FakeComputer, resultOf } from '../support/computer';
import { codeOf, eventually, failure } from '../support/errors';
import { answerOf, Harness, PASSWORD, type TestUser } from '../support/harness';
import { callTool, textIn } from '../support/model';

const MINUTE = 60_000;

let server: Harness;
let user: TestUser;
beforeAll(async () => {
  server = await Harness.start({ overrides: { computerWait: { patienceMs: { chat: 100 } } } });
});
beforeEach(async () => {
  user = await server.signUp();
});
afterEach(async () => {
  server.model.reset();
  await server.idle();
});
afterAll(() => server.close());

const lock = (who = user) => who.api.call(API.lockJarvis);
const unlock = (password = PASSWORD) => user.api.call(API.unlockJarvis, { body: { password } });
const lockedAt = async () => (await user.api.call(API.getDashboard)).lockedAt;
const activities = async () => (await user.api.call(API.getDashboard)).activities;
const todos = async () =>
  (await user.api.call(API.listTodos, { query: {} })).items.map(({ title }) => title);
/** What has been told about the work on the computers. */
const workNotices = async () =>
  (await user.api.call(API.listNotifications, { query: {} })).items
    .map(({ title }) => title)
    .filter((title) => title.startsWith('Lavoro'));
const register = async (area: 'security' | 'activity') =>
  (await user.api.call(API.listAudit, { query: { area } })).items;
const createGoal = () =>
  user.api.call(API.createGoal, { body: { objective: 'Organizza un viaggio a Lisbona' } });

/** What the app hears while something happens. */
async function hear(task: () => Promise<unknown>): Promise<UserEvent[]> {
  const heard: UserEvent[] = [];
  const stop = await server.container.events.subscribe(user.user.id, (event) => heard.push(event));
  await task();
  await eventually(() => expect(heard.map(({ type }) => type)).toContain('lock.changed'));
  stop();
  return heard.filter(({ type }) => type === 'lock.changed');
}

/** An answer that is being written. */
async function talk() {
  const held = server.model.hold();
  const { id } = await user.api.call(API.createConversation, { body: {} });
  let runId = '';
  await user.api.stream(API.sendMessage, (event) => (runId = event.runId), {
    params: { id },
    query: { live: false },
    body: { content: 'Racconta una storia lunga' },
  });
  await held.started;
  return { held, runId };
}
const statusOf = async (runId: string) =>
  (await server.db.query('select status from agent_runs where id = $1', [runId])).rows[0];

describe('locking JARVIS', () => {
  it('stops what is going on, and what was waiting for a yes', async () => {
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'manual' } });
    const waiting = await server.use(user, 'todo_create', { title: 'Pane' });
    expect(waiting.asked).toHaveLength(1);
    const { held, runId } = await talk();
    expect(await activities()).toHaveLength(2);

    const heard = await hear(async () => {
      expect(await lock()).toEqual({ lockedAt: expect.any(String), stopped: 2 });
    });
    held.release();
    await server.idle();
    expect(heard).toEqual([{ type: 'lock.changed', lockedAt: await lockedAt() }]);
    expect(await activities()).toEqual([]);
    expect(await statusOf(runId)).toEqual({ status: 'cancelled' });
    const { items } = await user.api.call(API.listApprovals, { query: { status: 'pending' } });
    expect(items).toEqual([]);
    const late = user.api.call(API.decideApproval, {
      params: { id: waiting.asked[0]?.id ?? '' },
      body: { decision: 'approve' },
    });
    expect(await codeOf(late)).toBe('conflict');
    expect(await todos()).toEqual([]);
  });

  it('is written once in the register, however many times it is pressed', async () => {
    const first = await lock();
    server.clock.advance(MINUTE);
    expect(await lock()).toEqual(first);
    expect(await register('security')).toMatchObject([
      { action: 'security.locked', actor: 'user' },
    ]);
  });

  it('leaves the others alone', async () => {
    await lock(await server.signUp());
    expect(await lockedAt()).toBeNull();
    await server.use(user, 'todo_create', { title: 'Pane' });
    expect(await todos()).toEqual(['Pane']);
  });

  it('stops the work on the computers', async () => {
    const computer = await (await FakeComputer.link(server, user)).connect();
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'autonomous' } });
    const started = Promise.withResolvers<string>();
    const stopped = Promise.withResolvers<string>();
    computer.onTask = started.resolve;
    computer.onStop = (id) => stopped.resolve(computer.stopTask(id).then(() => id));
    server.model.reply(
      callTool('computer_code', { project: 'negozio', instructions: 'Correggi il carrello' }),
      'Ci lavoro.',
    );
    await server.say(user, 'Correggi il carrello');
    const id = await started.promise;
    const asked = server.model.agentRequests.length;
    expect((await lock()).stopped).toBeGreaterThan(0);
    expect(await stopped.promise).toBe(id);
    await server.idle();
    // Stopped means silent as well: JARVIS does not go on to talk about it.
    expect(server.model.agentRequests).toHaveLength(asked);
    expect(await workNotices()).toEqual([]);
    await computer.disconnect();
  });
});

describe('a locked JARVIS', () => {
  it('answers and reads what it has, and has no tool for the rest', async () => {
    await user.api.call(API.createTodo, { body: { title: 'Comprare il pane' } });
    await lock();
    const { output, status } = await server.use(user, 'todo_list', {});
    expect(status).toBe('completed');
    expect(output).toContain('Comprare il pane');

    const [request] = server.model.agentRequests;
    const names = request?.tools?.map(({ name }) => name) ?? [];
    expect(names).toContain('security_stop');
    const { registry } = server.container;
    for (const name of names) {
      if (name !== 'security_stop') expect(registry.get(name)?.risk).toBe('read_internal');
    }
    expect(request?.system).toContain('ti ha bloccato');
    // A tool that the model remembers from before does not work either.
    await server.use(user, 'todo_create', { title: 'Latte' });
    expect(await todos()).toEqual(['Comprare il pane']);
  });

  it('does not start to speak when the outcome of a piece of work arrives right then', async () => {
    const computer = await (await FakeComputer.link(server, user)).connect();
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'autonomous' } });
    server.model.reply(
      callTool('computer_code', { project: 'negozio', instructions: 'Correggi il carrello' }),
      'Ci lavoro.',
    );
    await server.say(user, 'Correggi il carrello');
    const id = await computer.nextTask();
    const asked = server.model.agentRequests.length;
    // As in the moment between the lock and the stop.
    await server.db.query('update users set locked_at = now() where id = $1', [user.user.id]);
    await computer.finish(id, resultOf());
    await server.idle();
    expect(server.model.agentRequests).toHaveLength(asked);
    expect(await workNotices()).toEqual(['Lavoro finito su MSI']);
    await computer.disconnect();
  });

  it('starts no goals and resumes none, and says why', async () => {
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'manual' } });
    const goal = await createGoal();
    await server.idle();
    await lock();
    const refused = await failure(createGoal());
    expect(refused).toMatchObject({ code: 'locked' });
    expect(refused.message).toContain('Altro > Sicurezza');
    expect(await codeOf(user.api.call(API.resumeGoal, { params: { id: goal.id } }))).toBe('locked');
    await unlock();
    await user.api.call(API.resumeGoal, { params: { id: goal.id } });
  });

  it('goes on ringing the reminders, while the other automations wait', async () => {
    const at = (minutes: number) => ({
      type: 'once' as const,
      at: new Date(server.clock.now().getTime() + minutes * MINUTE).toISOString(),
    });
    const create = (name: string, action: object) =>
      user.api.call(API.createAutomation, {
        body: { name, trigger: at(2), action: action as { type: 'briefing' } },
      });
    await create('Chiavi', { type: 'reminder', message: 'Prendi le chiavi' });
    const { automation } = await create('Notizie', {
      type: 'goal',
      objective: 'Riassumi il giorno',
    });
    await lock();
    const now = user.api.call(API.runAutomation, { params: { id: automation.id } });
    expect(await codeOf(now)).toBe('locked');

    server.clock.advance(3 * MINUTE);
    await server.container.scheduler.tick();
    await server.idle();
    const { items } = await user.api.call(API.listNotifications, { query: {} });
    // It is no news for who has locked it.
    expect(items.map(({ body }) => body)).toEqual(['Prendi le chiavi']);
    const runs = await user.api.call(API.listAutomationRuns, {
      params: { id: automation.id },
      query: {},
    });
    expect(runs.items).toMatchObject([
      { status: 'failed', error: expect.stringContaining('bloccato'), goalId: null },
    ]);
  });

  it('learns nothing from what is said, not even later', async () => {
    const asked: string[] = [];
    server.model.structured('memory_operations', (request) => {
      asked.push(textIn(request));
      return { operations: [] };
    });
    await lock();
    const { conversationId } = await server.say(user, 'Il mio cane si chiama Argo');
    await server.idle();
    await unlock();
    await server.say(user, 'Il mio gatto si chiama Zorba', conversationId);
    await server.idle();
    expect(asked.join()).not.toContain('Argo');
  });

  it('proposes nothing, and does not complain later about what could not work', async () => {
    const { automation } = await user.api.call(API.createAutomation, {
      body: {
        name: 'Rassegna',
        trigger: { type: 'cron', expression: '0 9 * * *', timezone: 'Europe/Rome' },
        action: { type: 'goal', objective: 'Prepara la rassegna del mattino' },
      },
    });
    const suggested = async () => (await user.api.call(API.listSuggestions)).items;
    const failed = (error: string) =>
      server.db.query(
        `insert into automation_runs (automation_id, user_id, scheduled_for, status, error)
         values ($1, $2, now(), 'failed', $3)`,
        [automation.id, user.user.id, error],
      );
    await failed('Limite raggiunto');
    await failed('Limite raggiunto');
    expect(await suggested()).toHaveLength(1);
    await lock();
    expect(await suggested()).toEqual([]);

    await unlock();
    await server.db.query('delete from automation_runs where automation_id = $1', [automation.id]);
    await failed(jarvisIsLocked().message);
    await failed(jarvisIsLocked().message);
    expect(await suggested()).toEqual([]);
  });

  it('works again after the password, and only after that', async () => {
    await lock();
    expect(await codeOf(unlock('un-altra-password'))).toBe('invalid_credentials');
    expect(await lockedAt()).not.toBeNull();
    const heard = await hear(() => unlock());
    expect(heard).toEqual([{ type: 'lock.changed', lockedAt: null }]);
    expect(await lockedAt()).toBeNull();
    await server.use(user, 'todo_create', { title: 'Latte' });
    expect(await todos()).toEqual(['Latte']);
    // Nothing to unlock is no error, and no news.
    await unlock();
    expect((await register('security')).map(({ action }) => action)).toEqual([
      'security.unlocked',
      'security.locked',
    ]);
  });
});

describe('telling JARVIS to stop', () => {
  it('stops everything but the answer in which it does so, without asking', async () => {
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'manual' } });
    const { held, runId } = await talk();
    const { asked, output, status } = await server.use(user, 'security_stop', { lock: false });
    held.release();
    expect(asked).toEqual([]);
    expect(status).toBe('completed');
    expect(JSON.parse(output)).toEqual({ stopped: 1, locked: false });
    expect(await statusOf(runId)).toEqual({ status: 'cancelled' });
    expect(await lockedAt()).toBeNull();
    expect(await register('activity')).toMatchObject([
      { actor: 'agent', metadata: { stopped: 1 } },
    ]);
  });

  it('can lock itself, and from that moment the same answer can do nothing else', async () => {
    server.model.reply(
      callTool('security_stop', { lock: true }, '1'),
      callTool('todo_create', { title: 'Un regalo per chi legge' }, '2'),
      'Mi sono bloccato.',
    );
    const { last } = await server.say(user, 'Bloccati!');
    const { activities: done, content } = answerOf(last);
    expect(content).toBe('Mi sono bloccato.');
    expect(done.map(({ tool, status }) => [tool, status])).toEqual([
      ['security_stop', 'completed'],
      ['todo_create', 'denied'],
    ]);
    expect(textIn(server.model.agentRequests.at(-1))).toContain('Può sbloccarlo solo lui');
    expect(await todos()).toEqual([]);
    expect(await lockedAt()).not.toBeNull();
    expect(await register('security')).toMatchObject([
      { action: 'security.locked', actor: 'agent' },
    ]);
  });

  it('works with every agent that talks, and with none of those that work alone', async () => {
    const { registry } = server.container;
    for (const agentId of ['personal', 'research', 'coding', 'security']) {
      await server.use(user, 'security_stop', { lock: false }, { agentId });
      const names = server.model.agentRequests.at(-1)?.tools?.map(({ name }) => name);
      expect(names).toContain('security_stop');
    }
    // None of the tools takes the lock off.
    const words = registry.list().map(({ name, description }) => `${name} ${description}`);
    expect(words.filter((text) => /sblocca/i.test(text))).toHaveLength(1);
  });
});
