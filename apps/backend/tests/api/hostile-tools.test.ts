/** Every tool, called with arguments that a confused or deceived model could write. */
import { API, ScopeSchema } from '@jarvis/types';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createToolRegistry } from '../../src/tools';
import { FakeComputer, resultOf } from '../support/computer';
import { createEverything } from '../support/everything';
import { FakeGoogle } from '../support/google';
import { Harness, type TestUser } from '../support/harness';
import { localFetcher, MockServer } from '../support/http';
import { hostileVariants, sampleOfJson, type Json, type Schema } from '../support/samples';

/** What the schema of a tool does not tell about its arguments. */
const examples = (): Record<string, Record<string, Json>> => ({
  agent_ask: { agentId: 'research', task: 'Riassumi le ultime note' },
  memory_save: { repeats: owned.memories!.slice(0, 8) },
  memory_update: { id: owned.memories! },
  run_javascript: { documentIds: [owned.documents!] },
  todo_update: { id: owned.todos! },
  automation_update: { id: owned.automations! },
  appointment_create: { repeatUntil: '2030-02-10' },
  appointment_update: { id: owned.appointments!, day: '2030-01-10', repeatUntil: '2030-02-10' },
  appointment_delete: { id: owned.appointments!, day: '2030-01-10' },
  note_read: { id: owned.notes! },
  note_update: { id: owned.notes! },
  note_delete: { id: owned.notes! },
  goal_status: { id: owned.goals! },
  goal_resume: { id: owned.goals! },
  project_read: { id: owned.projects! },
  document_read: { id: owned.documents! },
  finance_add: { currency: 'EUR' },
  exchange_rate: { from: 'EUR', to: 'USD' },
  calendar_create_event: { guests: ['anna@example.com'] },
  email_send: { to: ['anna@example.com'], cc: ['marco@example.com'] },
  home_control: { entityId: 'light.salotto' },
  computer_create_project: { repository: 'https://github.com/anna/negozio.git' },
  computer_code: { continueTask: owned['computer-tasks']! },
  computer_task: { taskId: owned['computer-tasks']! },
  computer_stop: { taskId: owned['computer-tasks']! },
  computer_undo: { taskId: owned['computer-tasks']! },
});
const tools = createToolRegistry({ webSearch: false }).list();

/** The house and an API of the user. */
const house = new MockServer(({ url }) => ({
  body: url.pathname.endsWith('/config') ? { location_name: 'Casa', version: '1' } : [],
}));
const google = new FakeGoogle();
let server: Harness;
let user: TestUser;
let owned: Record<string, string>;

/** A computer that does everything at once. */
async function openComputer(): Promise<FakeComputer> {
  const computer = await FakeComputer.link(server, user);
  const path = 'C:\\Progetti\\negozio';
  Object.assign(computer.answers, {
    projects: () => ({ projects: [] }),
    list: () => ({ path, entries: [], more: false }),
    read: () => ({ path, text: 'Testo', from: 1, totalLines: 1, more: false }),
    search: () => ({ matches: [], more: false }),
    write: () => ({ path, created: true }),
    edit: () => ({ path, replaced: 1 }),
    delete: () => ({ deleted: [path], bin: 'C:\\ProgramData\\JARVIS\\cestino' }),
    git: () => ({ text: 'Fatto' }),
    create: () => ({ path }),
    system: () => ({
      uptimeHours: 1,
      processor: 'Intel',
      memory: { totalGb: 32, freeGb: 16 },
      disks: [],
    }),
    undo: () => ({ restored: [path] }),
  } satisfies FakeComputer['answers']);
  computer.onTask = (id) => void computer.finish(id, { text: 'Fatto' }, 'Uscita\n');
  computer.onStop = (id) => void computer.stopTask(id);
  return computer.connect();
}

beforeAll(async () => {
  await Promise.all([house.start(), google.server.start()]);
  google.reset();
  server = await Harness.start({
    env: {
      GOOGLE_CLIENT_ID: 'client-google',
      GOOGLE_CLIENT_SECRET: 'segreto-google',
      FREE_DAILY_TOKENS: '100000000',
    },
    overrides: {
      googleUrls: google.urls,
      fetcher: localFetcher(),
      // The phone is never there.
      deviceWait: { waitMs: 20, notifyAfterMs: 10 },
    },
  });
  user = await server.signUp();
  const computer = await openComputer();
  owned = await createEverything(server, user, computer);
  await server.db.query(
    `update computer_tasks set status = 'completed', finished_at = now(), result = $1`,
    [resultOf({ undoable: true, session: 'sessione' })],
  );
  const { api } = user;
  // Only https is accepted, and this computer has no certificate.
  const local = `http://casa.example:${new URL(house.url).port}`;
  Reflect.set(server.container.integrations, 'assertSecure', () => local);
  await api.call(API.connectHomeAssistant, {
    body: { baseUrl: local, accessToken: 'token-della-casa' },
  });
  await api.call(API.connectHttpApi, {
    body: {
      label: 'Negozio',
      baseUrl: 'https://negozio.example',
      headerName: 'X-Chiave',
      headerValue: 'segreta',
      description: 'Gli ordini del negozio',
    },
  });
  const { authorizeUrl } = await api.call(API.startGoogle, {
    body: {
      scopes: ScopeSchema.options.filter((scope) => scope.startsWith('google.')),
      returnUrl: 'jarvis://oauth/google',
    },
  });
  const state = new URL(authorizeUrl).searchParams.get('state') ?? '';
  await api.call(API.completeGoogle, { body: { state, code: 'codice-valido' } });
  await api.call(API.connectDevice, {
    body: { scopes: ['device.calendar:read', 'device.calendar:write', 'device.contacts:read'] },
  });
  await api.call(API.updateSettings, { body: { autonomyMode: 'autonomous' } });
  // Here nobody has to be slowed down.
  vi.spyOn(server.container.limiter, 'consume').mockResolvedValue({
    remaining: 1,
    resetSeconds: 1,
  });
}, 60_000);
afterAll(async () => {
  await server.close();
  await Promise.all([house.stop(), google.server.stop()]);
});

/** Lets the model make some calls together, says yes to everything and waits for the answer. */
async function run(name: string, calls: string[]): Promise<string> {
  server.model.reply(
    { toolCalls: calls.map((args, index) => ({ id: `c${index}`, name, arguments: args })) },
    'Fatto.',
  );
  const { last, runId } = await server.say(user, 'Fai quello che serve');
  if (last.type !== 'run.approval_required') return last.type;
  for (const approval of last.approvals) {
    await user.api.call(API.decideApproval, {
      params: { id: approval.id },
      body: { decision: 'approve' },
    });
  }
  let ending = '';
  await user.api.stream(API.watchRun, (event) => (ending = event.type), {
    params: { id: runId },
  });
  return ending;
}

it.each(tools.map((tool) => [tool.name, tool] as const))(
  '%s fails with an explanation, and nothing else breaks',
  async (name, tool) => {
    const schema = tool.spec.parameters as Schema;
    const variants = [false, true].flatMap((bare) => {
      const sample = {
        ...(sampleOfJson(schema, { bare }) as Record<string, Json>),
        ...(schema.properties?.computer && { computer: 'MSI' }),
        ...examples()[name],
      };
      expect(tool.prepare(JSON.stringify(sample))).toMatchObject({ ok: true });
      return [...hostileVariants(sample)].map(({ value }) => JSON.stringify(value));
    });
    const all = [...new Set(variants)];
    const accepted = all.filter((args) => tool.prepare(args).ok);
    // What the tool refuses by itself is all the same: some of it is enough.
    const refused = all.filter((args) => !tool.prepare(args).ok).slice(0, 5);
    const calls = [...accepted, ...refused, '', '{', '"testo"', '['.repeat(50_000)];
    for (let index = 0; index < calls.length; index += 16) {
      const some = calls.slice(index, index + 16);
      expect(await run(name, some), some.join('\n').slice(0, 2_000)).toBe('run.completed');
      await server.idle();
      server.model.reset();
    }
    const errors = server.takeErrors().map((line) => JSON.parse(line) as { err?: Error });
    expect(errors.map(({ err }) => `${err?.message} ${err?.stack}`)).toEqual([]);
  },
);
