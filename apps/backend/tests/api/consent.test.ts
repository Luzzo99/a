/**
 * Nothing of a person reaches the company that owns the AI before they agree, or after they change
 * their mind.
 */
import {
  HashEmbeddingModel,
  type RealtimeProvider,
  type SpeechProvider,
  type WebSearchProvider,
} from '@jarvis/ai-engine';
import { AppError } from '@jarvis/shared';
import { API, type Endpoint } from '@jarvis/types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeComputer } from '../support/computer';
import { codeOf, eventually } from '../support/errors';
import { areaOf, createEverything, pathOf } from '../support/everything';
import { Harness, type TestUser } from '../support/harness';
import { callTool, TestModel } from '../support/model';
import { sampleOf } from '../support/samples';

/** Every call to the AI, of any kind. */
const reached: string[] = [];
function watched<T extends object>(name: string, provider: T): T {
  return new Proxy(provider, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]): unknown => {
        reached.push(`${name}.${String(key)}`);
        return (value as (...args: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}

const realtime: RealtimeProvider = {
  createSession: async () => ({
    clientSecret: 'ek_prova',
    expiresAt: new Date(Date.now() + 60_000),
    model: 'voce',
  }),
  connect: async () => ({ answer: 'v=0\r\nrisposta', callId: 'rtc_1' }),
  hangUp: async () => undefined,
};
const speech: SpeechProvider = {
  transcribe: async () => 'Buongiorno',
  synthesize: async () => ({ audio: new Uint8Array([1]), mimeType: 'audio/mpeg' }),
};
const webSearch: WebSearchProvider = {
  search: async () => ({
    answer: null,
    results: [],
    usage: { inputTokens: 1, cachedInputTokens: 0, outputTokens: 1 },
  }),
};

const model = new TestModel();
let server: Harness;
let person: TestUser;
beforeAll(async () => {
  server = await Harness.start({
    env: { OPENAI_API_KEY: 'sk-prova' },
    overrides: {
      model: watched('model', model),
      embeddings: watched('embeddings', new HashEmbeddingModel(1536)),
      realtime: watched('realtime', realtime),
      speech: watched('speech', speech),
      webSearch: watched('webSearch', webSearch),
    },
  });
});
beforeEach(async () => {
  person = await server.signUp();
});
afterEach(async () => {
  model.reset();
  await server.idle();
  reached.length = 0;
});
afterAll(() => server.close());

const note = () => {
  const form = new FormData();
  form.append('file', new Blob(['Note'], { type: 'text/plain' }), 'note.txt');
  return form;
};
const consent = (granted: boolean, { api } = person) =>
  api.call(API.setAiConsent, { body: { granted } });
/** What reached the AI from here on. */
async function reachedDuring(work: () => Promise<unknown>): Promise<string[]> {
  await server.idle();
  reached.length = 0;
  await work();
  await server.idle();
  return [...new Set(reached.splice(0))];
}
const actionsOf = async ({ api } = person) =>
  (await api.call(API.listAudit, { query: { area: 'account' } })).items.map(({ action }) => action);

describe('the consent', () => {
  it('is asked, given and withdrawn, and the log remembers it', async () => {
    const fresh = await server.signUp({ consent: false });
    expect(fresh.user.aiConsentAt).toBeNull();
    const { aiConsentAt } = await consent(true, fresh);
    expect(Date.parse(aiConsentAt ?? '')).toBeGreaterThan(Date.now() - 60_000);
    // Saying it again changes nothing, not even the date.
    server.clock.advance(5_000);
    expect(await consent(true, fresh)).toMatchObject({ aiConsentAt });
    expect(await fresh.api.call(API.getMe)).toMatchObject({ aiConsentAt });
    expect(await consent(false, fresh)).toMatchObject({ aiConsentAt: null });
    expect(await actionsOf(fresh)).toEqual([
      'account.ai_consent_withdrawn',
      'account.ai_consent_given',
    ]);
  });

  it('is not needed where the answers are made by this server', async () => {
    const demo = await Harness.start();
    const user = await demo.signUp({ consent: false });
    expect(user.user.aiConsentAt).toBeNull();
    expect((await demo.say(user, 'Ciao')).last.type).toBe('run.completed');
    await demo.close();
  });
});

describe('what the server offers', () => {
  /** Bodies that get to the bottom, where the ones made up from the schema stop earlier. */
  const BODIES: Record<string, object> = {
    createConversation: {},
    createMemory: { content: 'Ama il mare', kind: 'preference' },
    updateMemory: { content: 'Ama la montagna' },
    createGoal: { objective: 'Organizza la settimana', mode: 'autonomous' },
    createVoiceSession: { conversationId: null },
    sendMessage: { content: 'Ciao' },
    decidePlan: { decision: 'approve' },
    updateAutomation: { name: 'Rassegna' },
  };
  /** They would end the session or change the consent itself. */
  const LEFT_OUT = [
    'setAiConsent',
    'logout',
    'revokeSession',
    'revokeOtherSessions',
    'changePassword',
    'deleteAccount',
  ];
  const endOf = ([name, { method }]: [string, Endpoint]) =>
    method === 'DELETE' ? 2 : Number(['stopActivities', 'lockJarvis'].includes(name));
  const endpoints = (Object.entries(API) as [string, Endpoint][])
    .filter(([name, endpoint]) => !endpoint.public && !LEFT_OUT.includes(name))
    // What is stopped or deleted cannot be asked for any more.
    .sort((one, other) => endOf(one) - endOf(other));

  let computer: FakeComputer;

  async function ask(name: string, endpoint: Endpoint, id: string): Promise<void> {
    const { headers: own } = endpoint.computer ? computer : person;
    const headers: Record<string, string> = { ...own };
    let body: string | FormData | undefined;
    if (name === 'uploadDocument' || name === 'transcribe') {
      body = new FormData();
      const type = name === 'transcribe' ? 'audio/m4a' : 'text/plain';
      body.append('file', new Blob(['Note'], { type }), name === 'transcribe' ? 'a.m4a' : 'a.txt');
    } else if (endpoint.body) {
      body = JSON.stringify(BODIES[name] ?? sampleOf(endpoint.body));
      headers['content-type'] = 'application/json';
    }
    const query = endpoint.path.endsWith('/search') ? '?q=note' : '';
    const response = await fetch(`${server.url}${pathOf(endpoint, id)}${query}`, {
      method: endpoint.method,
      headers,
      ...(body ? { body } : {}),
    });
    // These channels never end by themselves.
    if (name === 'watchEvents' || name === 'followCommands') await response.body?.cancel();
    else await response.arrayBuffer();
  }

  /** Asks for everything once. Gives what reached the AI. */
  async function askForEverything(owned: Record<string, string>): Promise<string[]> {
    const names: string[] = [];
    for (const [name, endpoint] of endpoints) {
      const calls = await reachedDuring(() => ask(name, endpoint, owned[areaOf(endpoint)] ?? ''));
      if (calls.length > 0) names.push(name);
    }
    return names.sort();
  }

  /** One object of every kind, and an automation that needs the AI. */
  async function prepare(): Promise<Record<string, string>> {
    computer = await FakeComputer.link(server, person);
    const owned = await createEverything(server, person, computer);
    const { automation } = await person.api.call(API.createAutomation, {
      body: {
        name: 'Rassegna',
        trigger: { type: 'webhook' },
        action: { type: 'goal', objective: 'Riassumi le notizie' },
      },
    });
    return { ...owned, automations: automation.id };
  }

  it('uses the AI in these requests, for who agreed', async () => {
    expect(await askForEverything(await prepare())).toEqual([
      'createGoal',
      'createMemory',
      'createVoiceSession',
      'decidePlan',
      'runAutomation',
      'searchDocuments',
      'searchMemories',
      'sendMessage',
      'speak',
      'transcribe',
      'updateMemory',
      'uploadDocument',
    ]);
  }, 60_000);

  it('never uses it for who did not agree', async () => {
    const owned = await prepare();
    await consent(false);
    expect(await askForEverything(owned)).toEqual([]);
  }, 60_000);

  it('says what is missing, and the rest keeps working', async () => {
    const { api } = person;
    const memory = await api.call(API.createMemory, {
      body: { content: 'Ama il mare', kind: 'preference' },
    });
    await consent(false);
    const calls = await reachedDuring(async () => {
      expect(await codeOf(server.say(person, 'Ciao'))).toBe('consent_required');
      for (const refused of [
        () => api.call(API.createGoal, { body: { objective: 'Organizza la settimana' } }),
        () => api.call(API.createMemory, { body: { content: 'Ama il tè', kind: 'preference' } }),
        () => api.call(API.searchMemories, { query: { q: 'mare' } }),
        () => api.call(API.createVoiceSession, { body: { conversationId: null } }),
        () => api.download(API.speak, { body: { text: 'Ciao' } }),
        () => api.upload(API.uploadDocument, note()),
        () => api.call(API.saveAnswer, { body: { kind: 'message', id: memory.id } }),
        () => api.upload(API.uploadImage, note()),
      ]) {
        expect(await codeOf(refused())).toBe('consent_required');
      }
      // What a person already has remains theirs, to be read, changed and deleted.
      expect((await api.call(API.listMemories, { query: {} })).items).toHaveLength(1);
      const params = { id: memory.id };
      await api.call(API.updateMemory, { params, body: { pinned: true } });
      await api.call(API.deleteMemory, { params });
      await api.call(API.createTodo, { body: { title: 'Pane' } });
      await api.download(API.exportData);
    });
    expect(calls).toEqual([]);
  });
});

describe('the work in the background', () => {
  it('stops when the consent is withdrawn', async () => {
    const { api } = person;
    const call = await api.call(API.createVoiceSession, { body: { conversationId: null } });
    await api.call(API.connectVoiceSession, {
      params: { id: call.id },
      body: { token: call.token, offer: 'v=0\r\nofferta' },
    });
    model.reply(callTool('memory_delete', { id: crypto.randomUUID(), content: 'Niente' }));
    const waiting = await server.say(person, 'Dimentica');
    expect(waiting.last.type).toBe('run.approval_required');
    const answer = model.hold('C’era una', ' volta.');
    const said = server.say(person, 'Raccontami una storia');
    await answer.started;
    const planned = await api.call(API.createGoal, {
      body: { objective: 'Riordina la casa', mode: 'manual' },
    });
    await eventually(async () => {
      const { status } = await api.call(API.getGoal, { params: { id: planned.id } });
      expect(status).toBe('awaiting_plan_approval');
    });

    reached.length = 0;
    await consent(false);
    expect((await said).last.type).toBe('run.cancelled');
    answer.release();
    await server.idle();
    // The call is ended also at the provider, which needs nothing else to be told.
    expect(reached).toEqual(['realtime.hangUp']);
    const { status } = await api.call(API.getGoal, { params: { id: planned.id } });
    expect(status).toBe('cancelled');
    const { items } = await api.call(API.listApprovals, { query: { status: 'pending' } });
    expect(items).toEqual([]);
    const { rows } = await server.db.query(
      `select 1 from agent_runs
       where user_id = $1 and status not in ('completed', 'failed', 'cancelled')`,
      [person.user.id],
    );
    expect(rows).toEqual([]);
  });

  it('stops at the next step when who runs the server asks everybody again', async () => {
    const { api } = person;
    const call = await api.call(API.createVoiceSession, { body: { conversationId: null } });
    model.structured('plan', () => ({
      steps: ['primo', 'secondo'].map((key) => ({
        key,
        title: key,
        agentId: 'personal',
        instructions: `Svolgi ${key}`,
        dependsOn: [],
        successCriteria: 'Fatto',
      })),
    }));
    const answers = [model.hold('Primo', '.'), model.hold('Secondo', '.')];
    const { id } = await api.call(API.createGoal, {
      body: { objective: 'Riordina la casa', mode: 'autonomous' },
    });
    await Promise.all(answers.map((answer) => answer.started));
    await server.db.query('update users set ai_consent_at = null');
    reached.length = 0;
    for (const answer of answers) answer.release();
    await server.idle();
    const connected = api.call(API.connectVoiceSession, {
      params: { id: call.id },
      body: { token: call.token, offer: 'v=0\r\nofferta' },
    });
    expect(await codeOf(connected)).toBe('consent_required');
    expect(reached).toEqual([]);
    // What was already done is not lost.
    const goal = await api.call(API.getGoal, { params: { id } });
    expect(goal.status).toBe('partial');
    expect(goal.result).toContain('Primo.');
    expect(goal.error).toContain('consenso');
  });

  it('never starts with what comes from outside, and explains why', async () => {
    const { webhookUrl } = await person.api.call(API.createAutomation, {
      body: {
        name: 'Rassegna',
        trigger: { type: 'webhook' },
        action: { type: 'goal', objective: 'Riassumi le notizie' },
      },
    });
    await consent(false);
    const calls = await reachedDuring(async () => {
      const { pathname } = new URL(webhookUrl ?? '');
      const answer = await fetch(`${server.url}${pathname}`, { method: 'POST', body: 'Ciao' });
      expect(answer.ok).toBe(true);
    });
    expect(calls).toEqual([]);
    const { items } = await person.api.call(API.listGoals, { query: {} });
    const goal = await person.api.call(API.getGoal, { params: { id: items[0]?.id ?? '' } });
    expect(goal.status).toBe('failed');
    expect(goal.error).toContain('consenso');
  });

  it('leaves alone an answer to repeat, a document to read and a conversation to summarise', async () => {
    const { api } = person;
    model.reply({ error: new AppError('ai_refused', 'Rifiutato') });
    const { runId, conversationId, last } = await server.say(person, 'Ciao');
    expect(last.type).toBe('run.failed');
    await server.idle();
    await consent(false);
    const calls = await reachedDuring(async () => {
      const again = api.stream(API.retryRun, () => undefined, { params: { id: runId } });
      expect(await codeOf(again)).toBe('consent_required');
      const { rows } = await server.db.query<{ id: string }>(
        `insert into documents (user_id, name, mime_type, size, status, upload)
         values ($1, 'note.txt', 'text/plain', 4, 'processing', $2) returning id`,
        [person.user.id, Buffer.from('Note')],
      );
      await server.db.transaction(async (tx) => {
        const { jobs } = server.container;
        await jobs.enqueue(tx, 'document.process', { documentId: rows[0]?.id ?? '' });
        await jobs.enqueue(tx, 'conversation.maintain', { conversationId });
      });
    });
    expect(calls).toEqual([]);
    const { items } = await api.call(API.listDocuments, { query: {} });
    expect(items[0]).toMatchObject({ status: 'failed' });
    expect(items[0]?.error).toContain('consenso');
  });

  it('converts for a new model only what belongs to who agreed', async () => {
    const other = await server.signUp();
    for (const { api, user } of [person, other]) {
      await api.call(API.createMemory, { body: { content: 'Ama il mare', kind: 'preference' } });
      await api.upload(API.uploadDocument, note());
      await server.idle();
      for (const table of ['memories', 'document_chunks']) {
        await server.db.query(
          `update ${table} set embedding_model = 'vecchio' where user_id = $1`,
          [user.id],
        );
      }
    }
    await consent(false);
    await server.container.scheduler.tick();
    const old = async (table: string) => {
      const { rows } = await server.db.query<{ user_id: string }>(
        `select user_id from ${table} where embedding_model = 'vecchio'`,
      );
      return rows.map((row) => row.user_id);
    };
    expect(await old('memories')).toEqual([person.user.id]);
    expect(await old('document_chunks')).toEqual([person.user.id]);
  });
});
