import { API, type Activity } from '@jarvis/types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeComputer, resultOf } from '../support/computer';
import { eventually } from '../support/errors';
import { Harness, type TestUser } from '../support/harness';
import { callTool } from '../support/model';

let server: Harness;
let user: TestUser;
beforeAll(async () => {
  server = await Harness.start();
});
beforeEach(async () => {
  user = await server.signUp();
});
afterEach(async () => {
  server.model.reset();
  await server.idle();
});
afterAll(() => server.close());

const home = () => user.api.call(API.getDashboard);
const history = async (query: { limit?: number; cursor?: string } = {}, who = user) =>
  who.api.call(API.listActivities, { query });
const send = async (text: string) => {
  const { id } = await user.api.call(API.createConversation, { body: {} });
  let runId = '';
  await user.api.stream(API.sendMessage, (event) => (runId = event.runId), {
    params: { id },
    query: { live: false },
    body: { content: text },
  });
  return { conversationId: id, runId };
};
/** A goal of one step, whose work waits until it is told to go on. */
async function startGoal() {
  server.model.structured('plan', () => ({
    steps: ['uno', 'due'].map((key, index) => ({
      key,
      title: `Passo ${key}`,
      agentId: 'research',
      instructions: `Svolgi ${key}`,
      dependsOn: index === 0 ? [] : ['uno'],
      successCriteria: 'È completo',
    })),
  }));
  server.model.structured('verification', () => ({ passed: true, issues: [] }));
  server.model.text(() => 'Risultato');
  const held = server.model.hold();
  const goal = await user.api.call(API.createGoal, { body: { objective: 'Organizza la cena' } });
  await held.started;
  return { goal, held };
}

describe('what is going on', () => {
  it('is an answer being written, with the tool in use', async () => {
    const held = server.model.hold();
    const { conversationId, runId } = await send('Quanti pianeti ci sono?');
    await held.started;
    expect((await home()).activities).toEqual([
      {
        id: runId,
        kind: 'answer',
        title: 'Quanti pianeti ci sono?',
        detail: null,
        intent: null,
        agentId: 'personal',
        status: 'working',
        progress: null,
        conversationId,
        goalId: null,
        startedAt: expect.any(String),
        finishedAt: null,
      },
    ]);
    held.release();
    await server.idle();
    expect((await home()).activities).toEqual([]);
  });

  it('is an answer that waits for the person, and says for what', async () => {
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'manual' } });
    server.model.reply(callTool('todo_create', { title: 'Pane' }), 'Fatto.');
    const { runId } = await send('Aggiungi il pane');
    await eventually(async () => {
      expect((await home()).activities).toMatchObject([
        {
          id: runId,
          status: 'waiting',
          intent: 'command',
          detail: 'Aggiungere l\'attività "Pane"',
        },
      ]);
    });
  });

  it('is a goal, with the step it has reached', async () => {
    const { goal, held } = await startGoal();
    expect((await home()).activities).toMatchObject([
      {
        id: goal.id,
        kind: 'goal',
        title: 'Organizza la cena',
        detail: 'Passo uno',
        agentId: 'research',
        status: 'working',
        progress: 0,
        goalId: goal.id,
      },
    ]);
    const second = server.model.hold();
    held.release();
    await second.started;
    expect((await home()).activities).toMatchObject([{ detail: 'Passo due', progress: 0.5 }]);
    second.release();
    await server.idle();
    expect((await home()).activities).toEqual([]);
    expect((await home()).history).toMatchObject([
      { id: goal.id, kind: 'goal', title: 'Organizza la cena', status: 'done', progress: 1 },
    ]);
  });

  it('is work on a computer', async () => {
    const computer = await (await FakeComputer.link(server, user)).connect();
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'autonomous' } });
    const started = Promise.withResolvers<string>();
    computer.onTask = started.resolve;
    server.model.reply(
      callTool('computer_code', { project: 'negozio', instructions: 'Correggi il carrello' }),
      'Ci lavoro.',
    );
    await send('Correggi il carrello');
    const id = await started.promise;
    await computer.report(id, { step: 'Legge cart.ts' });
    await eventually(async () => {
      expect((await home()).activities).toContainEqual(
        expect.objectContaining({ id, kind: 'computer', detail: 'Legge cart.ts' }),
      );
    });
    await computer.finish(id, resultOf({ text: 'Corretto' }));
    await server.idle();
    // One entry for the work, none for the call that started it.
    expect((await history()).items).toMatchObject([{ id, kind: 'computer', status: 'done' }]);
    await computer.disconnect();
  });
});

describe('the history', () => {
  it('has what was done and looked for outside, not what was only read at home', async () => {
    await server.use(user, 'todo_create', { title: 'Latte' });
    await server.use(user, 'todo_list', {});
    await server.use(user, 'project_create', { name: 'Trasloco' });
    const { items } = await history();
    expect(items).toMatchObject([
      { kind: 'action', title: 'Creare il progetto "Trasloco"', status: 'done' },
      {
        kind: 'action',
        title: 'Aggiungere l\'attività "Latte"',
        status: 'done',
        agentId: 'personal',
        conversationId: expect.any(String),
      },
    ]);
    expect(items).toHaveLength(2);
    expect((await home()).history).toEqual(items);
  });

  it('arrives one page at a time, without repeating or losing anything', async () => {
    for (const title of ['Uno', 'Due', 'Tre', 'Quattro', 'Cinque']) {
      await server.use(user, 'todo_create', { title });
    }
    // Many things can end at the same instant.
    await server.db.query('update tool_executions set finished_at = now() where user_id = $1', [
      user.user.id,
    ]);
    const all: Activity[] = [];
    let cursor: string | undefined;
    do {
      const page = await history({ limit: 2, cursor });
      expect(page.items.length).toBeLessThanOrEqual(2);
      all.push(...page.items);
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(new Set(all.map((item) => item.id)).size).toBe(5);
    expect(all.map((item) => /"(\w+)"/.exec(item.title)?.[1]).sort()).toEqual(
      ['Uno', 'Due', 'Tre', 'Quattro', 'Cinque'].sort(),
    );
  });

  it('says what the person refused, and belongs to that person', async () => {
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'manual' } });
    const { asked } = await server.use(user, 'todo_create', { title: 'Uova' });
    await user.api.call(API.decideApproval, {
      params: { id: asked[0]!.id },
      body: { decision: 'deny' },
    });
    await server.idle();
    expect((await history()).items).toMatchObject([{ status: 'denied' }]);
    expect((await history({}, await server.signUp())).items).toEqual([]);
  });

  it('goes away with the conversation in which it was done', async () => {
    await server.use(user, 'todo_create', { title: 'Miele' });
    const [entry] = (await history()).items;
    await user.api.call(API.deleteConversation, { params: { id: entry!.conversationId! } });
    expect((await history()).items).toEqual([]);
  });
});

describe('stopping everything', () => {
  it('ends answers, goals and work on the computers at once', async () => {
    const { goal, held } = await startGoal();
    const answer = server.model.hold();
    const { runId } = await send('Racconta una storia lunga');
    await answer.started;
    expect((await home()).activities).toHaveLength(2);
    expect(await user.api.call(API.stopActivities)).toEqual({ stopped: 2 });
    held.release();
    answer.release();
    await server.idle();
    const { activities, history: done } = await home();
    expect(activities).toEqual([]);
    expect(done).toMatchObject([{ id: goal.id, status: 'stopped' }]);
    const { rows } = await server.db.query('select status from agent_runs where id = $1', [runId]);
    expect(rows).toEqual([{ status: 'cancelled' }]);
    const { items } = await user.api.call(API.listAudit, { query: { area: 'activity' } });
    expect(items).toMatchObject([{ action: 'activity.stopped', metadata: { stopped: 2 } }]);
  });

  it('touches nobody else, and is no error when there is nothing to stop', async () => {
    const other = await server.signUp();
    const held = server.model.hold();
    await send('Conta fino a mille');
    await held.started;
    expect(await other.api.call(API.stopActivities)).toEqual({ stopped: 0 });
    expect((await home()).activities).toHaveLength(1);
    held.release();
  });
});

describe('the rest of the home page', () => {
  it('counts the tools that may be used, and shows how far the projects are', async () => {
    const before = await home();
    expect(before.agentCount).toBe((await user.api.call(API.listAgents)).items.length);
    await user.api.call(API.setToolRule, {
      params: { name: 'todo_create' },
      body: { rule: 'never' },
    });
    expect((await home()).toolCount).toBe(before.toolCount - 1);

    const project = await user.api.call(API.createProject, { body: { name: 'Trasloco' } });
    const old = await user.api.call(API.createProject, { body: { name: 'Vecchio' } });
    await user.api.call(API.updateProject, {
      params: { id: old.id },
      body: { status: 'archived' },
    });
    for (const title of ['Scatole', 'Furgone']) {
      await user.api.call(API.createTodo, { body: { title, projectId: project.id } });
    }
    const [todo] = (await user.api.call(API.listTodos, { query: {} })).items;
    await user.api.call(API.updateTodo, {
      params: { id: todo!.id },
      body: { completed: true },
    });
    expect((await home()).projects).toMatchObject([
      { name: 'Trasloco', openTodos: 1, doneTodos: 1 },
    ]);
  });

  it('puts what is new where it belongs in an order chosen before', async () => {
    const order = ['usage', 'todos', 'approvals', 'goals'].map((id) => ({ id, visible: true }));
    await server.db.query(
      `insert into user_settings (user_id, settings) values ($1, $2)
       on conflict (user_id) do update set settings = excluded.settings`,
      [user.user.id, { dashboard: order }],
    );
    const { dashboard } = await user.api.call(API.getSettings);
    expect(dashboard.map(({ id }) => id)).toEqual([
      'usage',
      'todos',
      'projects',
      'history',
      'conversations',
      'memory',
      'finance',
      'approvals',
      'agenda',
      'suggestions',
      'goals',
      'reminders',
    ]);
  });
});
