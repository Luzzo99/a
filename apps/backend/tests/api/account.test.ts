import { API, type UserSettings } from '@jarvis/types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EXPORTED_TABLES, NOT_EXPORTED } from '../../src/security/account-service';
import { codeOf } from '../support/errors';
import { png } from '../support/files';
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

const erase = (password: string, owner = user) =>
  owner.api.call(API.deleteAccount, { body: { password, confirm: 'ELIMINA' } });
const exported = async (owner = user) => {
  const { data, mimeType } = await owner.api.download(API.exportData);
  expect(mimeType).toContain('application/json');
  return JSON.parse(Buffer.from(data).toString('utf8')) as Record<string, object[]>;
};

/** Every table that says to whom its rows belong. */
async function tablesOfUsers(): Promise<string[]> {
  const { rows } = await server.db.query<{ name: string }>(
    `select table_name as name from information_schema.columns
     where column_name = 'user_id' and table_schema = current_schema() order by table_name`,
  );
  return rows.map((row) => row.name);
}

/** Something in every part of the application. */
async function useEverything(owner: TestUser): Promise<void> {
  const { api } = owner;
  const project = await api.call(API.createProject, { body: { name: 'Casa' } });
  await api.call(API.createTodo, { body: { title: 'Imbiancare', projectId: project.id } });
  await api.call(API.createMemory, { body: { content: 'Ama il mare', kind: 'preference' } });
  await api.call(API.createTransaction, {
    body: { kind: 'expense', amountCents: 1_250, category: 'pranzo', occurredOn: '2026-03-01' },
  });
  await api.call(API.createAutomation, {
    body: {
      name: 'Sveglia',
      trigger: { type: 'cron', expression: '0 7 * * *', timezone: 'Europe/Rome' },
      action: { type: 'reminder', message: 'Buongiorno' },
    },
  });
  await api.call(API.createAgent, {
    body: { name: 'Cuoco', description: 'Cucina', instructions: 'Proponi ricette', tools: [] },
  });
  await api.call(API.registerPushDevice, { body: { provider: 'fcm', token: 'token-segreto' } });
  await api.call(API.connectDevice, { body: { scopes: ['device.calendar:read'] } });
  await api.call(API.createGoal, { body: { objective: 'Organizza la festa', mode: 'manual' } });
  await server.container.documents.saveText(owner.user.id, { name: 'Lista', content: 'Pane' });
  const photo = await server.container.images.upload(owner.user.id, {
    name: 'fiori.png',
    data: png(),
  });
  server.model.reply(callTool('todo_create', { title: 'Comprare i fiori' }), 'Fatto.');
  await server.say(owner, 'Ricordami i fiori', undefined, [photo]);
  await server.idle();
}

describe('the profile', () => {
  it('is read and changed', async () => {
    const changed = await user.api.call(API.updateMe, {
      body: { displayName: 'Lucia', timezone: 'Asia/Tokyo', locale: 'en' },
    });
    expect(changed).toMatchObject({
      displayName: 'Lucia',
      timezone: 'Asia/Tokyo',
      locale: 'en',
      email: user.user.email,
    });
    expect(await user.api.call(API.getMe)).toEqual(changed);
    const wrong = user.api.call(API.updateMe, { body: { timezone: 'Marte/Base' } });
    expect(await codeOf(wrong)).toBe('validation_error');
  });
});

describe('the settings', () => {
  const get = () => user.api.call(API.getSettings);
  const set = (body: Partial<UserSettings>) => user.api.call(API.updateSettings, { body });

  it('change one at a time and keep the others', async () => {
    const before = await get();
    expect(before.autonomyMode).toBe('assisted');
    await set({ memoryEnabled: false });
    await set({ voice: { ...before.voice, voice: 'sage' } });
    expect(await get()).toEqual({
      ...before,
      memoryEnabled: false,
      voice: { ...before.voice, voice: 'sage' },
    });
  });

  it('are not changed by an app that does not know of them', async () => {
    const { voice } = await get();
    await set({ voice: { ...voice, speakNotices: false } });
    const { speakNotices: _, ...known } = voice;
    const { voice: after } = await user.api.call(API.updateSettings, {
      body: { voice: { ...known, speed: 1.25 } },
    });
    expect(after).toEqual({ ...voice, speakNotices: false, speed: 1.25 });
    await set({ memoryEnabled: false });
    expect((await get()).voice).toEqual(after);
  });

  it('hold the dashboard in the order chosen by the user', async () => {
    const { dashboard } = await get();
    const mine = [...dashboard].reverse().map((widget) => ({ ...widget, visible: false }));
    expect((await set({ dashboard: mine })).dashboard).toEqual(mine);
    expect((await get()).dashboard).toEqual(mine);
    const twice = [...dashboard, dashboard[0]] as UserSettings['dashboard'];
    expect(await codeOf(set({ dashboard: twice }))).toBe('validation_error');
  });

  it('leave a trace when they give JARVIS more freedom', async () => {
    await set({ autonomyMode: 'autonomous' });
    await set({ autonomyMode: 'autonomous' });
    const { items } = await user.api.call(API.listAudit, { query: { area: 'settings' } });
    expect(items).toMatchObject([
      { actor: 'user', action: 'settings.autonomy_changed', target: 'autonomous' },
    ]);
  });
});

describe('the dashboard', () => {
  it('gathers what matters now', async () => {
    await useEverything(user);
    server.clock.set('2026-03-20T10:00:00Z');
    const today = server.asUser(
      await server.client().call(API.refresh, { body: { refreshToken: user.tokens.refreshToken } }),
    );
    const dashboard = await today.api.call(API.getDashboard);
    server.clock.set(new Date().toISOString());
    expect(dashboard).toMatchObject({
      memoryCount: 1,
      finance: { currency: 'EUR', expenseCents: 1_250 },
      reminders: [{ name: 'Sveglia' }],
      conversations: [{ agentId: 'personal' }],
      activities: [{ kind: 'goal', title: 'Organizza la festa' }],
    });
    expect(dashboard.todos.map((todo) => todo.title).sort()).toEqual([
      'Comprare i fiori',
      'Imbiancare',
    ]);
  });
});

describe('agents of the user', () => {
  const body = {
    name: 'Cuoco',
    description: 'Cucina con quello che c’è',
    instructions: 'Proponi ricette con pochi ingredienti',
    tools: ['todo_create', 'web_search'],
  };

  it('are created, used, changed and deleted', async () => {
    const agent = await user.api.call(API.createAgent, {
      body: { ...body, tools: ['todo_create'] },
    });
    expect(agent).toMatchObject({ builtin: false, name: 'Cuoco' });
    const { id } = await user.api.call(API.createConversation, { body: { agentId: agent.id } });
    await server.say(user, 'Che cosa cucino?', id);
    const request = server.model.agentRequests.at(-1);
    expect(request?.system).toContain('Proponi ricette con pochi ingredienti');
    // Whoever talks with the user learns from what they correct, can be stopped and reminds them again.
    expect(request?.tools?.map((tool) => tool.name)).toEqual([
      'todo_create',
      'memory_save',
      'security_stop',
      'reminder_create',
    ]);

    const params = { id: agent.id };
    await user.api.call(API.updateAgent, {
      params,
      body: { ...body, tools: [], instructions: 'Solo ricette vegetariane' },
    });
    const { items } = await user.api.call(API.listAgents);
    expect(items.at(-1)).toMatchObject({ tools: [], instructions: 'Solo ricette vegetariane' });
    await user.api.call(API.deleteAgent, { params });
    expect((await user.api.call(API.listAgents)).items).toHaveLength(items.length - 1);
    // Its conversations go on with the main agent.
    const { last } = await server.say(user, 'E adesso?', id);
    expect(last.type).toBe('run.completed');
  });

  it('cannot have tools that do not exist, replace the built-in ones or be endless', async () => {
    const create = (extra: object = {}) =>
      user.api.call(API.createAgent, { body: { ...body, tools: [], ...extra } });
    expect(await codeOf(create({ tools: ['formatta_disco'] }))).toBe('validation_error');
    const builtin = user.api.call(API.updateAgent, {
      params: { id: 'personal' },
      body: { ...body, tools: [] },
    });
    expect(await codeOf(builtin)).toBe('validation_error');
    for (let index = 0; index < 20; index += 1) await create();
    expect(await codeOf(create())).toBe('conflict');
  });
});

describe('the data of a person', () => {
  it('are all in the export, or left out for a stated reason', async () => {
    const listed = [...EXPORTED_TABLES, ...Object.keys(NOT_EXPORTED)].sort();
    expect(await tablesOfUsers()).toEqual(listed);
  });

  it('can be downloaded, without technical secrets', async () => {
    await useEverything(user);
    const data = await exported();
    for (const [name, count] of Object.entries({
      projects: 1,
      todos: 2,
      messages: 2,
      memories: 1,
      transactions: 1,
      automations: 1,
      custom_agents: 1,
      documents: 1,
      goals: 1,
      images: 1,
      tool_executions: 1,
    })) {
      expect(data[name], name).toHaveLength(count);
    }
    expect(data).toMatchObject({
      profile: { email: user.user.email },
      settings: { autonomyMode: 'assisted' },
      documents: [{ name: 'Lista.md', content: 'Pane' }],
      messages: [{ attachments: [{ kind: 'image', name: 'fiori.png' }] }, { attachments: [] }],
      images: [{ name: 'fiori.png', mime_type: 'image/png', data: png().toString('base64') }],
    });
    const text = JSON.stringify(data);
    for (const secret of ['token-segreto', 'scrypt', 'password_hash', user.tokens.refreshToken]) {
      expect(text).not.toContain(secret);
    }
  });

  it('are exported completely also when they are many', async () => {
    await server.db.query(
      `insert into todos (user_id, title) select $1, 'Attività ' || n from generate_series(1, 1203) n`,
      [user.user.id],
    );
    const { todos } = await exported();
    expect(new Set(todos?.map((todo) => (todo as { title: string }).title)).size).toBe(1_203);
  });

  it('are deleted for ever, with the password and a written confirmation', async () => {
    const other = await server.signUp();
    await useEverything(other);
    await useEverything(user);
    expect(await codeOf(erase('password-sbagliata'))).toBe('invalid_credentials');
    const unconfirmed = user.api.call(API.deleteAccount, {
      body: { password: user.password, confirm: 'elimina' as 'ELIMINA' },
    });
    expect(await codeOf(unconfirmed)).toBe('validation_error');

    await erase(user.password);
    for (const table of await tablesOfUsers()) {
      const count = async (owner: TestUser) =>
        (await server.db.query(`select 1 from ${table} where user_id = $1`, [owner.user.id]))
          .rowCount;
      expect(await count(user), table).toBe(0);
    }
    expect(await codeOf(user.api.call(API.getMe))).toMatch(/unauthenticated|session_revoked/);
    // The other account did not lose anything and the address can be used again.
    expect((await exported(other)).messages).toHaveLength(2);
    await server.signUp({ email: user.user.email });
  });

  it('are deleted also in the middle of an answer', async () => {
    const answer = server.model.hold('C’era una', ' volta.');
    const sent = server.say(user, 'Raccontami una storia');
    await answer.started;
    await erase(user.password);
    // Nobody has to wait for an answer that will never arrive.
    await sent;
    answer.release();
    await server.idle();
    const { rowCount } = await server.db.query('select 1 from users where id = $1', [user.user.id]);
    expect(rowCount).toBe(0);
  });
});
