import { ApiClient, silentLogger, type HttpFetch } from '@jarvis/shared';
import {
  API,
  STANDALONE_ACCOUNT,
  type AutomationAction,
  type AutomationTrigger,
  type RunEvent,
  type SendMessageRequest,
} from '@jarvis/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IsolatedRunner } from '../../backend/src/core/isolated';
import type { AppLogger } from '../../backend/src/core/logger';
import { readMigrations } from '../../backend/src/database/migrator';
import { png } from '../../backend/tests/support/files';
import { createTestDatabase } from '../../backend/tests/support/harness';
import { callTool, TestModel } from '../../backend/tests/support/model';
import { ServerLink } from '../src/page/server-link';
import { RequestLine } from '../src/server/http';
import { createServer } from '../src/server/server';

/** The server inside the page, and the app that talks with it, without the page around them. */

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let model: TestModel;
const opened: (() => Promise<void>)[] = [];

beforeEach(async () => {
  database = await createTestDatabase();
  model = new TestModel();
});
afterEach(async () => {
  for (const close of opened.splice(0)) await close();
  await database.db.close();
  await database.drop();
});

/** What happens every time the page is opened. */
async function open(token: string | null = null) {
  const { container, server } = await createServer({
    db: database.db,
    migrations: readMigrations(),
    model,
    webSearch: null,
    photos: 20,
    isolated: new IsolatedRunner(),
    logger: silentLogger as AppLogger,
  });
  const line = new RequestLine(server, (message) => {
    if (message.type.startsWith('answer.')) link.receive(message as never);
  });
  const link: ServerLink = new ServerLink((message) => {
    if (message.type === 'request' || message.type === 'request.abort') void line.receive(message);
  });
  container.startWorkers();
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    server.close();
    await container.jobs.stop(1_000);
  };
  opened.push(close);
  let session = token;
  const api = new ApiClient({
    baseUrl: () => 'https://pagina.example',
    fetch: ((url: string, init: RequestInit) => link.fetch(new URL(url), init)) as HttpFetch,
    accessToken: async () => session,
  });
  const begin = async () => {
    const { tokens } = await api.call(API.register, {
      body: {
        ...STANDALONE_ACCOUNT,
        displayName: 'Luca',
        device: { name: 'Pagina', platform: 'web' },
      },
    });
    session = tokens.accessToken;
    await api.call(API.setAiConsent, { body: { granted: true } });
    return tokens.accessToken;
  };
  const say = async (content: string, attachments: SendMessageRequest['attachments'] = []) => {
    const { id } = await api.call(API.createConversation, { body: {} });
    const events: RunEvent[] = [];
    await api.stream(API.sendMessage, (event) => events.push(event), {
      params: { id },
      body: { content, attachments },
    });
    return events.at(-1);
  };
  return { api, begin, say, close, container, link };
}

const outcome = async (request: Promise<unknown>) =>
  request.then(
    () => 'accepted',
    (error: Error) => error.message,
  );

describe('the server inside the page', () => {
  it('says what can be done from there, and is for one person only', async () => {
    const { api, begin } = await open();
    await expect(api.call(API.getCapabilities)).resolves.toMatchObject({
      ai: 'claude',
      standalone: true,
      signUp: true,
      voiceRealtime: false,
      speech: false,
      webSearch: false,
      images: true,
      passwordReset: false,
      siri: false,
      integrations: [],
    });
    await begin();
    await expect(api.call(API.getCapabilities)).resolves.toMatchObject({ signUp: false });
    const tools = (await api.call(API.listTools)).items.map(({ name }) => name);
    expect(tools).toEqual(expect.arrayContaining(['reminder_create', 'todo_create']));
    for (const missing of ['web_search', 'web_fetch', 'exchange_rate', 'automation_create']) {
      expect(tools).not.toContain(missing);
    }
    expect(
      tools.filter((name) => /^(gmail|calendar|contacts|home|http|drive)_/.test(name)),
    ).toEqual([]);
    const agents = (await api.call(API.listAgents)).items.map(({ id }) => id);
    expect(agents).toContain('research');
    expect(agents).not.toContain('smart_home');
  });

  it('has no address where Siri could bring a question', async () => {
    const { api, begin, link } = await open();
    await begin();
    expect(await outcome(api.call(API.createSiri))).toContain('solo a un server JARVIS');
    const address = new URL(`https://pagina.example/v1/ask/jvs_${'a'.repeat(43)}`);
    const answer = await link.fetch(address, { method: 'POST', body: 'Che ore sono?' });
    expect(answer.status).toBe(404);
  });

  it('rings reminders, and starts nothing by itself that asks Claude', async () => {
    const { api, begin } = await open();
    await begin();
    const daily = { type: 'cron' as const, expression: '0 8 * * *', timezone: 'Europe/Rome' };
    const reminder = { type: 'reminder' as const, message: 'Bevi' };
    const goal = { type: 'goal' as const, objective: 'Riassumi la giornata' };
    const create = (trigger: AutomationTrigger, action: AutomationAction) =>
      outcome(api.call(API.createAutomation, { body: { name: 'Prova', trigger, action } }));
    expect(await create(daily, reminder)).toBe('accepted');
    const refused = 'soltanto promemoria';
    expect(await create(daily, goal)).toContain(refused);
    expect(await create({ type: 'webhook' }, reminder)).toContain(refused);
  });

  it('tells the model where it is, and does what it asks', async () => {
    const { api, begin, say } = await open();
    await begin();
    model.reply(callTool('todo_create', { title: 'Latte' }), 'Fatto.');
    await expect(say('Segna il latte')).resolves.toMatchObject({ type: 'run.completed' });
    expect(model.agentRequests[0]?.system).toContain('dentro una pagina web');
    expect(model.agentRequests[0]?.system).toContain('Altro > Computer');
    const { items } = await api.call(API.listTodos);
    expect(items.map(({ title }) => title)).toEqual(['Latte']);
  });

  it('tells who often asks for code how to have it work on a PC', async () => {
    const { api, begin } = await open();
    await begin();
    await database.db.query(
      `insert into agent_runs (user_id, kind, agent_id, mode, status)
       select id, 'chat', 'coding', 'assisted', 'completed' from users, generate_series(1, 3)`,
    );
    const { items } = await api.call(API.listSuggestions);
    expect(items).toContainEqual(
      expect.objectContaining({
        text: expect.stringContaining('Da questa pagina non lo raggiungo'),
        action: { type: 'open', label: 'Come si fa', data: { screen: 'computers' } },
      }),
    );
  });

  it('receives a photo and gives it to the model', async () => {
    const { api, begin, say } = await open();
    await begin();
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(png(6, 5))], { type: 'image/png' }), 'gatto.png');
    const photo = await api.upload(API.uploadImage, form, { query: {} });
    expect(photo).toMatchObject({ name: 'gatto.png', width: 6, height: 5 });
    const { data, mimeType } = await api.download(API.getImage, { params: { id: photo.id } });
    expect(mimeType).toBe('image/png');
    expect(Buffer.from(data)).toEqual(png(6, 5));
    await expect(say('Chi è?', [{ kind: 'image', id: photo.id }])).resolves.toMatchObject({
      message: { content: expect.any(String) },
    });
    expect(JSON.stringify(model.agentRequests[0]?.messages)).toContain(
      png(6, 5).toString('base64'),
    );
  });

  it('keeps its keys and its data, and takes up what was left half-way', async () => {
    const first = await open();
    const token = await first.begin();
    await first.api.call(API.createTodo, { body: { title: 'Latte' } });
    await first.close();
    await database.db.query(
      `insert into jobs (type, queue, payload, state, attempts, locked_by, locked_until)
       values ('reminders.unknown', 'background', '{}', 'running', 1, gen_random_uuid(), now() + interval '1 day')`,
    );

    const second = await open(token);
    const { items } = await second.api.call(API.listTodos);
    expect(items.map(({ title }) => title)).toEqual(['Latte']);
    const { rows } = await database.db.query<{ state: string }>(
      `select state from jobs where type = 'reminders.unknown'`,
    );
    expect(rows).toEqual([{ state: 'queued' }]);
  });
});
