import { AppError } from '@jarvis/shared';
import { API, type GoalDetail, type UserEvent } from '@jarvis/types';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { codeOf, eventually } from '../support/errors';
import { Harness, type TestUser } from '../support/harness';
import { callTool, textIn } from '../support/model';

let server: Harness;
let user: TestUser;
beforeAll(async () => {
  server = await Harness.start();
});
afterEach(async () => {
  server.model.reset();
  await server.idle();
});
afterAll(() => server.close());

interface Step {
  key: string;
  agentId?: string;
  dependsOn?: string[];
}
const plan = (...steps: Step[]) => ({
  steps: steps.map(({ key, agentId = 'personal', dependsOn = [] }) => ({
    key,
    title: `Passo ${key}`,
    agentId,
    instructions: `Svolgi ${key}`,
    dependsOn,
    successCriteria: `${key} è completo`,
  })),
});
const passed = { passed: true, issues: [] };

/** Prepares the plan and an answer for each step, recognised by its instructions. */
function prepare(
  steps: Step[],
  answers: Record<string, string> = {},
  verify: (prompt: string) => { passed: boolean; issues: string[] } = () => passed,
) {
  server.model.structured('plan', () => plan(...steps));
  server.model.structured('verification', (request) => verify(textIn(request)));
  server.model.text(() => 'Risultato complessivo');
  const answer = (request: { messages: readonly { content?: unknown }[] }) => {
    const task = /Svolgi (\w+)/.exec(String(request.messages[0]?.content))?.[1] ?? '';
    return answers[task] ?? `Fatto ${task}`;
  };
  server.model.reply(...Array.from({ length: 12 }, () => answer));
}

const start = (owner: TestUser, extra: object = {}) =>
  owner.api.call(API.createGoal, {
    body: { objective: 'Organizza un viaggio a Lisbona', ...extra },
  });
const read = (owner: TestUser, id: string) => owner.api.call(API.getGoal, { params: { id } });
const statuses = (goal: GoalDetail) => goal.steps.map((step) => `${step.key}:${step.status}`);

describe('a goal', () => {
  it('is planned, carried out in order, checked and delivered', async () => {
    user = await server.signUp();
    prepare([
      { key: 'voli', agentId: 'research' },
      { key: 'alberghi', agentId: 'research' },
      { key: 'programma', agentId: 'planning', dependsOn: ['voli', 'alberghi'] },
    ]);
    const conversation = await user.api.call(API.createConversation, { body: {} });
    const goal = await start(user, { conversationId: conversation.id });
    expect(goal).toMatchObject({ status: 'planning', progress: 0, result: null });
    await server.idle();

    const done = await read(user, goal.id);
    expect(done).toMatchObject({
      status: 'completed',
      progress: 1,
      result: 'Risultato complessivo',
      error: null,
    });
    expect(statuses(done)).toEqual(['voli:completed', 'alberghi:completed', 'programma:completed']);
    expect(done.steps.every((step) => step.verification?.passed)).toBe(true);

    // The last step received the results of the ones before it, and each agent its own role.
    const requests = server.model.agentRequests;
    const last = requests.find((item) =>
      JSON.stringify(item.messages).includes('Svolgi programma'),
    );
    expect(JSON.stringify(last?.messages)).toContain('Fatto voli');
    expect(JSON.stringify(last?.messages)).toContain('Fatto alberghi');
    expect(last?.system).toContain('Planning');
    expect(requests.indexOf(last as never)).toBe(2);

    // The user is told in the conversation and with a notification.
    const messages = await user.api.call(API.listMessages, {
      params: { id: conversation.id },
      query: {},
    });
    expect(messages.items[0]).toMatchObject({
      role: 'assistant',
      content: 'Risultato complessivo',
      source: 'automation',
    });
    const inbox = await user.api.call(API.listNotifications, { query: {} });
    expect(inbox.items[0]).toMatchObject({
      kind: 'goal',
      title: 'Obiettivo completato',
      data: { screen: 'goal', goalId: goal.id, conversationId: conversation.id },
    });
  });

  it('of one step gives back its result without rewriting it', async () => {
    user = await server.signUp();
    prepare([{ key: 'unico' }], { unico: 'Ecco la risposta intera.' });
    const goal = await start(user);
    await server.idle();
    expect((await read(user, goal.id)).result).toBe('Ecco la risposta intera.');
    expect(server.model.requests.filter((item) => !item.output)).toHaveLength(1);
  });

  it('tries again once when the check finds a problem', async () => {
    user = await server.signUp();
    let checks = 0;
    prepare([{ key: 'conto' }], {}, () => {
      checks += 1;
      return checks === 1 ? { passed: false, issues: ['Manca il totale'] } : passed;
    });
    const goal = await start(user);
    await server.idle();
    const done = await read(user, goal.id);
    expect(done).toMatchObject({ status: 'completed', steps: [{ attempts: 2 }] });
    const second = JSON.stringify(server.model.agentRequests[1]?.messages);
    expect(second).toContain('Manca il totale');
    expect(second).toContain('Fatto conto');
    expect(second).toContain('Non ripetere azioni già riuscite');
  });

  it('says what did not work and keeps the rest', async () => {
    user = await server.signUp();
    prepare([{ key: 'uno' }, { key: 'due' }, { key: 'tre', dependsOn: ['due'] }], {}, (prompt) =>
      prompt.includes('Svolgi due') ? { passed: false, issues: ['Dati inventati'] } : passed,
    );
    const goal = await start(user);
    await server.idle();
    const done = await read(user, goal.id);
    expect(done.status).toBe('partial');
    expect(statuses(done)).toEqual(['uno:completed', 'due:failed', 'tre:skipped']);
    expect(done.error).toContain('Dati inventati');
    expect(done.result).toBe('Risultato complessivo');
    const [notice] = (await user.api.call(API.listNotifications, { query: {} })).items;
    expect(notice?.title).toBe('Obiettivo completato in parte');
  });

  it('fails clearly when nothing works', async () => {
    user = await server.signUp();
    prepare([{ key: 'uno' }], {}, () => ({ passed: false, issues: ['Incompleto'] }));
    const goal = await start(user);
    await server.idle();
    expect(await read(user, goal.id)).toMatchObject({ status: 'failed', result: null });
  });

  it('survives an agent that breaks', async () => {
    user = await server.signUp();
    server.model.structured('plan', () => plan({ key: 'a' }, { key: 'b' }));
    server.model.structured('verification', () => passed);
    server.model.text(() => 'Con quello che ho trovato');
    server.model.reply({ error: new AppError('ai_refused', 'Rifiutato') }, 'Fatto l’altro');
    const goal = await start(user);
    await server.idle();
    const done = await read(user, goal.id);
    expect(done.status).toBe('partial');
    expect(done.steps.map((step) => step.status).sort()).toEqual(['completed', 'failed']);
  });

  it('that cannot be planned is closed with the reason', async () => {
    user = await server.signUp();
    server.model.structured('plan', () => new AppError('ai_refused', 'Richiesta rifiutata'));
    const goal = await start(user);
    await server.idle();
    expect(await read(user, goal.id)).toMatchObject({
      status: 'failed',
      error: 'Richiesta rifiutata',
      steps: [],
    });
  });

  it('runs at most three steps at the same time', async () => {
    user = await server.signUp();
    let running = 0;
    let most = 0;
    const keys = ['a', 'b', 'c', 'd', 'e'];
    server.model.structured('plan', () => plan(...keys.map((key) => ({ key }))));
    server.model.structured('verification', () => passed);
    const held = keys.map(() => server.model.hold('In corso', '.'));
    const goal = await start(user);
    for (const item of held) {
      void item.started.then(() => {
        running += 1;
        most = Math.max(most, running);
      });
    }
    await eventually(() => expect(running).toBe(3));
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(running).toBe(3);
    for (const item of held) {
      item.release();
      running -= 1;
    }
    await server.idle();
    expect(most).toBe(3);
    expect((await read(user, goal.id)).status).toBe('completed');
  });
});

describe('in manual mode', () => {
  it('nothing starts before the plan is approved', async () => {
    user = await server.signUp();
    prepare([{ key: 'uno' }]);
    const goal = await start(user, { mode: 'manual' });
    await server.idle();
    expect(await read(user, goal.id)).toMatchObject({
      status: 'awaiting_plan_approval',
      steps: [{ status: 'pending' }],
    });
    expect(server.model.agentRequests).toHaveLength(0);
    const [notice] = (await user.api.call(API.listNotifications, { query: {} })).items;
    expect(notice).toMatchObject({ kind: 'approval', data: { goalId: goal.id } });

    const decide = (decision: 'approve' | 'reject') =>
      user.api.call(API.decidePlan, { params: { id: goal.id }, body: { decision } });
    await decide('approve');
    await server.idle();
    expect((await read(user, goal.id)).status).toBe('completed');
    expect(await codeOf(decide('approve'))).toBe('conflict');
  });

  it('a refused plan is cancelled', async () => {
    user = await server.signUp();
    prepare([{ key: 'uno' }]);
    const goal = await start(user, { mode: 'manual' });
    await server.idle();
    await user.api.call(API.decidePlan, {
      params: { id: goal.id },
      body: { decision: 'reject' },
    });
    expect(await read(user, goal.id)).toMatchObject({
      status: 'cancelled',
      steps: [{ status: 'cancelled' }],
    });
  });
});

describe('actions inside a goal', () => {
  it('wait for the user when they must, and the goal says so', async () => {
    user = await server.signUp();
    const memory = await user.api.call(API.createMemory, {
      body: { content: 'Vecchio indirizzo' },
    });
    server.model.structured('plan', () => plan({ key: 'pulizia' }, { key: 'altro' }));
    let evidence = '';
    server.model.structured('verification', (request) => {
      evidence += textIn(request);
      return passed;
    });
    server.model.text(() => 'Tutto fatto');
    const act = (request: { messages: readonly { content?: unknown }[] }) =>
      String(request.messages[0]?.content).includes('Svolgi pulizia')
        ? callTool('memory_delete', { id: memory.id, content: memory.content })
        : 'Fatto altro';
    server.model.reply(act, act, 'Cancellato');
    const goal = await start(user, { mode: 'autonomous' });
    await server.idle();
    const waiting = await read(user, goal.id);
    expect(waiting.status).toBe('awaiting_approval');
    expect(statuses(waiting)).toEqual(['pulizia:awaiting_approval', 'altro:completed']);
    expect(waiting.approvals).toMatchObject([{ tool: 'memory_delete', goalId: goal.id }]);

    await user.api.call(API.decideApproval, {
      params: { id: waiting.approvals[0]?.id ?? '' },
      body: { decision: 'approve' },
    });
    await server.idle();
    const done = await read(user, goal.id);
    expect(done.status).toBe('completed');
    expect(done.approvals).toEqual([]);
    expect((await user.api.call(API.listMemories, { query: {} })).total).toBe(0);
    // The check compares the words of the agent with what the tools really did.
    expect(evidence).toContain('memory_delete');
  });

  it('are told apart from the answers of the chat where the goal was started', async () => {
    user = await server.signUp();
    const { id: conversationId } = await user.api.call(API.createConversation, { body: {} });
    const memory = await user.api.call(API.createMemory, { body: { content: 'Vecchia casa' } });
    server.model.structured('plan', () => plan({ key: 'pulizia' }));
    server.model.reply(callTool('memory_delete', { id: memory.id, content: memory.content }));

    const events: UserEvent[] = [];
    const stop = new AbortController();
    const watching = user.api.stream(API.watchEvents, (event) => events.push(event), undefined, {
      signal: stop.signal,
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const goal = await start(user, { conversationId });
    await server.idle();
    await eventually(() =>
      expect(events).toContainEqual({
        type: 'run.updated',
        runId: expect.any(String) as string,
        conversationId: null,
        status: 'awaiting_approval',
      }),
    );
    stop.abort();
    await watching;
    const { run } = await user.api.call(API.getActiveRun, { params: { id: conversationId } });
    expect(run).toBeNull();
    const { items } = await user.api.call(API.listApprovals, { query: { status: 'pending' } });
    expect(items).toMatchObject([{ goalId: goal.id, conversationId }]);
    const inbox = await user.api.call(API.listNotifications, { query: {} });
    expect(inbox.items[0]?.data).toMatchObject({
      screen: 'approvals',
      approvalId: items[0]?.id,
      goalId: goal.id,
      conversationId,
    });
  });

  it('cannot start other goals', async () => {
    user = await server.signUp();
    prepare([{ key: 'uno' }]);
    await start(user);
    await server.idle();
    const offered = server.model.agentRequests[0]?.tools?.map((tool) => tool.name);
    expect(offered).toContain('todo_create');
    expect(offered).not.toContain('goal_start');
  });
});

describe('the user', () => {
  it('can stop a goal at any moment', async () => {
    user = await server.signUp();
    server.model.structured('plan', () => plan({ key: 'uno' }, { key: 'due', dependsOn: ['uno'] }));
    const held = server.model.hold();
    const goal = await start(user);
    await held.started;
    await user.api.call(API.cancelGoal, { params: { id: goal.id } });
    await server.idle();
    const stopped = await read(user, goal.id);
    expect(stopped.status).toBe('cancelled');
    expect(statuses(stopped)).toEqual(['uno:cancelled', 'due:cancelled']);
    expect(server.model.agentRequests).toHaveLength(1);
    expect(await codeOf(user.api.call(API.cancelGoal, { params: { id: goal.id } }))).toBe(
      'conflict',
    );
  });

  it('can have five goals going, even when they are all sent together', async () => {
    user = await server.signUp();
    prepare([{ key: 'uno' }]);
    const results = await Promise.allSettled(
      Array.from({ length: 7 }, () => start(user, { mode: 'manual' })),
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(5);
    await server.idle();
    const { items } = await user.api.call(API.listGoals, { query: { active: true } });
    expect(items).toHaveLength(5);
    await user.api.call(API.cancelGoal, { params: { id: items[0]?.id ?? '' } });
    await expect(start(user, { mode: 'manual' })).resolves.toMatchObject({ status: 'planning' });
  });

  it('can start one by talking to JARVIS and follow it', async () => {
    user = await server.signUp();
    prepare([{ key: 'uno' }], { uno: 'Ecco il programma di tre giorni.' });
    server.model.reset();
    server.model.structured('plan', () => plan({ key: 'uno' }));
    server.model.structured('verification', () => passed);
    server.model.reply(
      callTool('goal_start', { objective: 'Prepara un programma di tre giorni a Lisbona' }),
      'Me ne occupo in background.',
      'Ecco il programma di tre giorni.',
    );
    const { conversationId } = await server.say(user, 'Organizza tre giorni a Lisbona');
    await server.idle();
    const { items } = await user.api.call(API.listMessages, {
      params: { id: conversationId },
      query: {},
    });
    expect(items[0]?.content).toBe('Ecco il programma di tre giorni.');
    server.model.reply(callTool('goal_status', {}, 's'), 'È finito.');
    await server.say(user, 'A che punto è?', conversationId);
    expect(JSON.stringify(server.model.agentRequests.at(-1)?.messages.at(-1))).toContain('100%');
  });
});

describe('a goal that has stopped', () => {
  const resume = (id: string, who = user) => who.api.call(API.resumeGoal, { params: { id } });

  it('goes on from what is missing, and is delivered once more', async () => {
    user = await server.signUp();
    const { id: conversationId } = await user.api.call(API.createConversation, { body: {} });
    const steps = [{ key: 'voli' }, { key: 'alberghi' }, { key: 'giro', dependsOn: ['alberghi'] }];
    prepare(steps, {}, (prompt) =>
      prompt.includes('Svolgi alberghi') ? { passed: false, issues: ['Manca il prezzo'] } : passed,
    );
    const goal = await start(user, { conversationId });
    await server.idle();
    const stopped = await read(user, goal.id);
    expect(stopped.status).toBe('partial');
    expect(statuses(stopped)).toEqual(['voli:completed', 'alberghi:failed', 'giro:skipped']);

    server.model.reset();
    prepare(steps, { alberghi: 'Tre alberghi, con i prezzi' });
    server.model.text(() => 'Ecco tutto il viaggio');
    const resumed = await resume(goal.id);
    expect(resumed).toMatchObject({
      status: 'running',
      result: null,
      error: null,
      finishedAt: null,
      steps: [
        { key: 'voli', status: 'completed' },
        { key: 'alberghi', error: null, verification: null, output: null },
        { key: 'giro', status: 'pending' },
      ],
    });
    // It may have begun already.
    expect(['pending', 'running']).toContain(resumed.steps[1]?.status);
    await server.idle();
    expect(await read(user, goal.id)).toMatchObject({
      status: 'completed',
      result: 'Ecco tutto il viaggio',
      progress: 1,
    });
    const asked = server.model.agentRequests.map((request) => textIn(request, request.messages[0]));
    expect(asked.filter((text) => text.includes('Svolgi voli'))).toEqual([]);

    // Both times the chat where it began and the phone have heard of it.
    const { items } = await user.api.call(API.listMessages, {
      params: { id: conversationId },
      query: {},
    });
    expect(items.map(({ content }) => content)).toEqual([
      'Ecco tutto il viaggio',
      'Risultato complessivo',
    ]);
    const inbox = await user.api.call(API.listNotifications, { query: {} });
    expect(inbox.items.filter(({ data }) => data.goalId === goal.id)).toHaveLength(2);
    const { items: log } = await user.api.call(API.listAudit, { query: { area: 'goal' } });
    expect(log.map(({ action }) => action)).toContain('goal.resumed');
    expect(await codeOf(resume(goal.id))).toBe('conflict');
  });

  it('begins from the plan when it has none', async () => {
    user = await server.signUp();
    server.model.structured('plan', () => ({ steps: [] }));
    const goal = await start(user);
    await server.idle();
    expect(await read(user, goal.id)).toMatchObject({ status: 'failed', steps: [] });
    prepare([{ key: 'uno' }]);
    expect((await resume(goal.id)).status).toBe('planning');
    await server.idle();
    expect((await read(user, goal.id)).status).toBe('completed');
  });

  it('asks again to approve a plan that was refused', async () => {
    user = await server.signUp();
    prepare([{ key: 'uno' }]);
    const goal = await start(user, { mode: 'manual' });
    await server.idle();
    const decide = (decision: 'approve' | 'reject') =>
      user.api.call(API.decidePlan, { params: { id: goal.id }, body: { decision } });
    await decide('reject');
    expect((await resume(goal.id)).status).toBe('awaiting_plan_approval');
    await server.idle();
    expect(server.model.agentRequests).toEqual([]);
    await decide('approve');
    await server.idle();
    expect((await read(user, goal.id)).status).toBe('completed');
  });

  it('cannot be resumed by others, nor beyond the goals that can go on together', async () => {
    user = await server.signUp();
    prepare([{ key: 'uno' }]);
    const goals = [];
    for (let index = 0; index < 5; index += 1) goals.push(await start(user, { mode: 'manual' }));
    await server.idle();
    const [first] = goals;
    const other = await server.signUp();
    expect(await codeOf(resume(first!.id, other))).toBe('not_found');
    // Nor one that is going on.
    expect(await codeOf(resume(first!.id))).toBe('conflict');
    await user.api.call(API.cancelGoal, { params: { id: first!.id } });
    await start(user, { mode: 'manual' });
    await server.idle();
    expect(await codeOf(resume(first!.id))).toBe('conflict');
    expect((await read(user, first!.id)).status).toBe('cancelled');
  });

  it('can be resumed by talking to JARVIS, but not from inside another one', async () => {
    user = await server.signUp();
    server.model.structured('plan', () => ({ steps: [] }));
    const goal = await start(user);
    await server.idle();
    server.model.reset();
    server.model.structured('plan', () => plan({ key: 'uno' }));
    server.model.structured('verification', () => passed);
    const { asked } = await server.use(user, 'goal_resume', {
      id: goal.id,
      objective: 'il viaggio a Lisbona',
    });
    expect(asked).toEqual([]);
    await server.idle();
    const read = server.model.agentRequests.map((request) => textIn(request));
    expect(read).toContain(JSON.stringify({ id: goal.id, status: 'planning' }));
    const step = server.model.agentRequests.find((request) =>
      textIn(request, request.messages[0]).includes('Svolgi uno'),
    );
    const offered = step?.tools?.map(({ name }) => name);
    expect(offered).toContain('goal_status');
    expect(offered).not.toContain('goal_resume');
  });

  it('sees the run of its automation through', async () => {
    user = await server.signUp();
    const { automation } = await user.api.call(API.createAutomation, {
      body: {
        name: 'Rassegna',
        trigger: { type: 'cron', expression: '0 9 * * *', timezone: 'Europe/Rome' },
        action: { type: 'goal', objective: 'Prepara la rassegna del mattino' },
      },
    });
    const params = { id: automation.id };
    server.model.structured('plan', () => ({ steps: [] }));
    await user.api.call(API.runAutomation, { params });
    await server.idle();
    const lastRun = async () =>
      (await user.api.call(API.listAutomationRuns, { params, query: {} })).items[0];
    const failed = await lastRun();
    expect(failed).toMatchObject({ status: 'failed', error: expect.any(String) as string });
    const held = server.model.hold();
    prepare([{ key: 'uno' }]);
    await resume(failed?.goalId ?? '');
    await held.started;
    expect(await lastRun()).toMatchObject({ status: 'running', error: null });
    held.release();
    await server.idle();
    expect(await lastRun()).toMatchObject({ status: 'completed', error: null });
  });
});

describe('a server that stops in the middle', () => {
  it('leaves the goal to another one, which goes on from where it was', async () => {
    user = await server.signUp();
    prepare([{ key: 'uno' }, { key: 'due', dependsOn: ['uno'] }]);
    const goal = await start(user);
    // The first step has finished and its check was never done: the job starts again elsewhere.
    await server.idle();
    await server.db.query(
      `update goals set status = 'running', result = null, finished_at = null where id = $1`,
      [goal.id],
    );
    await server.db.query(
      `update goal_steps set status = 'pending', attempts = 0, output = null where goal_id = $1 and key = 'due'`,
      [goal.id],
    );
    const before = server.model.agentRequests.length;
    await server.container.jobs.enqueue(server.db, 'goal.advance', { goalId: goal.id });
    await server.container.jobs.enqueue(server.db, 'goal.advance', { goalId: goal.id });
    await server.idle();
    const done = await read(user, goal.id);
    expect(done.status).toBe('completed');
    expect(server.model.agentRequests.length).toBe(before + 1);
  });
});
