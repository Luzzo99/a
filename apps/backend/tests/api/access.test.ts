import { randomUUID } from 'node:crypto';
import { API, type Endpoint } from '@jarvis/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeComputer, PROFILE } from '../support/computer';
import { areaOf, createEverything, pathOf } from '../support/everything';
import { Harness, type TestUser } from '../support/harness';

let server: Harness;
let owner: TestUser;
let stranger: TestUser;
let strangeComputer: FakeComputer;

/** One object of every kind that belongs to `owner`, by the first part of the path. */
let owned: Record<string, string>;

/** A valid body for each endpoint that needs one: the refusal must not depend on a wrong body. */
const BODIES: Record<string, object> = {
  updateConversation: { title: 'Rubata' },
  sendMessage: { content: 'Ciao' },
  decideApproval: { decision: 'approve' },
  updateMemory: { content: 'Contenuto cambiato' },
  updateProject: { name: 'Rubato' },
  updateTodo: { title: 'Rubata' },
  updateAppointment: { title: 'Rubato' },
  updateNote: { text: 'Rubata' },
  decidePlan: { decision: 'approve' },
  updateAutomation: { name: 'Rubata' },
  updateAgent: {
    name: 'Rubato',
    description: 'Un agente rubato',
    instructions: 'Istruzioni cambiate da altri',
    tools: [],
  },
  connectVoiceSession: { token: 'inventato', offer: 'v=0\r\n' },
  callVoiceTool: { callId: 'c1', name: 'todo_list', arguments: '{}' },
  addVoiceTranscript: { itemId: 'i1', role: 'user', text: 'Ciao' },
  completeDeviceCommand: { status: 'failed', error: 'no' },
  renameComputer: { name: 'Rubato' },
  linkComputer: { code: 'AAAA-AAAA', name: 'Altro', profile: PROFILE },
  followCommands: { profile: PROFILE, running: [] },
  confirmPresence: { profile: PROFILE },
  answerRequest: { ok: false, error: 'no' },
  reportTask: { number: 0, output: 'Finto', step: null, end: null },
};

const endpoints = Object.entries(API) as [string, Endpoint][];
const secured = endpoints.filter(([, endpoint]) => !endpoint.public);
const byId = secured.filter(([, endpoint]) => endpoint.path.includes(':id'));

beforeAll(async () => {
  server = await Harness.start();
  owner = await server.signUp();
  stranger = await server.signUp();
  owned = await createEverything(server, owner, await FakeComputer.link(server, owner));
  strangeComputer = await FakeComputer.link(server, await server.signUp());
});
afterAll(() => server.close());

function request(name: string, endpoint: Endpoint, id: string, headers: Record<string, string>) {
  const body = endpoint.body ? JSON.stringify(BODIES[name] ?? {}) : undefined;
  return fetch(`${server.url}${pathOf(endpoint, id)}`, {
    method: endpoint.method,
    headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body } : {}),
  });
}

describe('without signing in', () => {
  it.each(secured)('%s is refused', async (name, endpoint) => {
    const response = await request(name, endpoint, randomUUID(), {});
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { code: 'unauthenticated' } });
  });

  it('only what serves to sign in is open', () => {
    const open = endpoints.filter(([, endpoint]) => endpoint.public).map(([name]) => name);
    expect(open.sort()).toEqual([
      'forgotPassword',
      'getCapabilities',
      'linkComputer',
      'login',
      'refresh',
      'register',
      'resetPassword',
    ]);
  });
});

describe('a token', () => {
  it.each(secured)('of the other kind does not open %s', async (name, endpoint) => {
    const { headers } = endpoint.computer ? stranger : strangeComputer;
    const response = await request(name, endpoint, randomUUID(), headers);
    expect(response.status).toBe(401);
  });
});

describe('what belongs to somebody else', () => {
  it.each(byId)('%s treats it as something that does not exist', async (name, endpoint) => {
    const id = owned[areaOf(endpoint)];
    expect(id, 'an object of this kind').toBeTruthy();
    const answerFor = async (target: string) => {
      const { headers } = endpoint.computer ? strangeComputer : stranger;
      const response = await request(name, endpoint, target, headers);
      const { error, ...rest } = (await response.json()) as { error?: Record<string, unknown> };
      return { status: response.status, code: error?.code, message: error?.message, ...rest };
    };
    const answer = await answerFor(id as string);
    expect(answer).toEqual(await answerFor(randomUUID()));
    if (name === 'listAutomationRuns') expect(answer).toMatchObject({ items: [] });
    // A computer must stop what the server knows nothing about.
    else if (name === 'reportTask') expect(answer).toMatchObject({ stop: true });
    else expect(answer.status).toBe(name === 'completeDeviceCommand' ? 409 : 404);
  });

  it('is still intact and visible to its owner', async () => {
    const { api } = owner;
    const id = (area: string) => ({ params: { id: owned[area] as string } });
    expect((await api.call(API.getConversation, id('conversations'))).title).not.toBe('Rubata');
    expect((await api.call(API.listTodos, { query: {} })).items).toHaveLength(1);
    expect((await api.call(API.listMemories, { query: {} })).items).toHaveLength(1);
    expect((await api.call(API.getGoal, id('goals'))).status).toBe('awaiting_plan_approval');
    expect((await api.call(API.listApprovals, { query: {} })).items[0]?.status).toBe('pending');
    expect((await api.call(API.listAutomations)).items).toHaveLength(1);
    expect((await api.call(API.listDocuments, { query: {} })).items).toHaveLength(1);
    expect((await api.call(API.listTransactions, { query: {} })).items).toHaveLength(1);
    expect((await api.call(API.listDeviceCommands)).items).toHaveLength(1);
    expect((await api.call(API.listProjects)).items[0]?.name).toBe('Casa');
    expect((await api.call(API.listComputers)).items[0]?.name).toBe('MSI');
    expect((await api.call(API.listComputerTasks, { query: {} })).items).toMatchObject([
      { status: 'running' },
    ]);
  });

  it('does not appear in the lists and in the searches of others', async () => {
    const { api } = stranger;
    const pages = [
      api.call(API.listConversations, { query: {} }),
      api.call(API.listTodos, { query: {} }),
      api.call(API.listMemories, { query: {} }),
      api.call(API.listGoals, { query: {} }),
      api.call(API.listApprovals, { query: {} }),
      api.call(API.listDocuments, { query: {} }),
      api.call(API.listTransactions, { query: {} }),
      api.call(API.listNotifications, { query: {} }),
      api.call(API.listProjects),
      api.call(API.listAutomations),
      api.call(API.listDeviceCommands),
      api.call(API.listComputerTasks, { query: {} }),
      api.call(API.searchMessages, { query: { q: 'ciao' } }),
      api.call(API.searchMemories, { query: { q: 'tè' } }),
      api.call(API.searchDocuments, { query: { q: 'note' } }),
    ];
    for (const page of await Promise.all(pages)) expect(page.items).toEqual([]);
    const { items } = await api.call(API.listAgents);
    expect(items.every((agent) => agent.builtin)).toBe(true);
  });

  it('cannot be linked to something of one own', async () => {
    const projectId = owned.projects as string;
    const attempts = {
      createConversation: { projectId },
      createTodo: { title: 'Dentro', projectId },
      createMemory: { content: 'Dentro il progetto', kind: 'project', projectId },
      createGoal: { objective: 'Entrare', conversationId: owned.conversations },
    };
    for (const [name, body] of Object.entries(attempts)) {
      const endpoint = API[name as keyof typeof attempts];
      const response = await fetch(`${server.url}${endpoint.path}`, {
        method: 'POST',
        headers: { ...stranger.headers, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(response.status, name).toBe(404);
    }
    const form = new FormData();
    form.append('file', new Blob(['Note'], { type: 'text/plain' }), 'note.txt');
    const upload = await fetch(`${server.url}/v1/documents?projectId=${projectId}`, {
      method: 'POST',
      headers: stranger.headers,
      body: form,
    });
    expect(upload.status).toBe(404);
  });
});

describe('malformed input', () => {
  it.each([
    ['an id that is not one', 'GET', '/v1/goals/1%20or%201=1', undefined, 400],
    ['a body that is not JSON', 'POST', '/v1/todos', '{"title":', 400],
    ['an unknown path', 'GET', '/v1/niente', undefined, 404],
    ['a cursor made up', 'GET', '/v1/notifications?cursor=%27%3B--', undefined, 400],
    ['a page too long', 'GET', '/v1/todos?limit=5000', undefined, 400],
    ['a body too long', 'POST', '/v1/todos', JSON.stringify({ title: 'x'.repeat(300_000) }), 413],
  ])('%s is refused without breaking the server', async (_name, method, path, body, status) => {
    const response = await fetch(`${server.url}${path}`, {
      method,
      headers: { ...owner.headers, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body } : {}),
    });
    expect(response.status).toBe(status);
    expect(await response.json()).toHaveProperty('error.code');
  });

  it('refuses a format that is not JSON', async () => {
    const response = await fetch(`${server.url}/v1/todos`, {
      method: 'POST',
      headers: { ...owner.headers, 'content-type': 'text/xml' },
      body: '<todo/>',
    });
    expect(response.status).toBe(415);
  });

  it('does not let extra fields through', async () => {
    const response = await fetch(`${server.url}/v1/me`, {
      method: 'PATCH',
      headers: { ...owner.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ displayName: 'Mario', plan: 'pro', email: 'altro@example.com' }),
    });
    expect(await response.json()).toMatchObject({ plan: 'free', email: owner.user.email });
  });

  it('has valid examples for every endpoint that needs a body', () => {
    for (const [name, endpoint] of byId) {
      if (endpoint.body) expect(endpoint.body.safeParse(BODIES[name]).success, name).toBe(true);
    }
  });
});
