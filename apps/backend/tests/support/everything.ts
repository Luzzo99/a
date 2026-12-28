import { randomUUID } from 'node:crypto';
import { API, type Endpoint } from '@jarvis/types';
import type { FakeComputer } from './computer';
import { png } from './files';
import type { Harness, TestUser } from './harness';

/** A task in progress on a computer. */
export async function createTask(
  server: Harness,
  computer: FakeComputer,
  conversationId: string | null = null,
): Promise<string> {
  const { rows } = await server.db.query<{ id: string }>(
    `insert into computer_tasks (user_id, computer_id, conversation_id, agent_id, title, work, status)
     select user_id, id, $2, 'coding', 'Prove', $3, 'running' from computers where id = $1
     returning id`,
    [
      computer.id,
      conversationId,
      { kind: 'command', folder: 'negozio', command: 'npm test', minutes: 5, confirmed: false },
    ],
  );
  return rows[0]?.id ?? '';
}

/** Something that the server has asked a computer, and waits for. */
export async function createQuestion(server: Harness, computer: FakeComputer): Promise<string> {
  const id = randomUUID();
  await server.container.kv.set(`computer-reply:${id}`, computer.id, 3_600);
  return id;
}

/** Creates one object of every kind for the user. Gives their ids, by the first part of the path. */
export async function createEverything(
  server: Harness,
  owner: TestUser,
  computer: FakeComputer,
): Promise<Record<string, string>> {
  const { api, user } = owner;
  const { conversationId, runId } = await server.say(owner, 'Ciao');
  const project = await api.call(API.createProject, { body: { name: 'Casa' } });
  const todo = await api.call(API.createTodo, { body: { title: 'Comprare il pane' } });
  const memory = await api.call(API.createMemory, {
    body: { content: 'Preferisce il tè', kind: 'preference' },
  });
  const goal = await api.call(API.createGoal, { body: { objective: 'Riordina', mode: 'manual' } });
  const automation = await api.call(API.createAutomation, {
    body: {
      name: 'Da fuori',
      trigger: { type: 'webhook' },
      action: { type: 'reminder', message: 'Arrivato' },
    },
  });
  const agent = await api.call(API.createAgent, {
    body: {
      name: 'Cuoco',
      description: 'Aiuta in cucina',
      instructions: 'Proponi ricette semplici',
      tools: [],
    },
  });
  const transaction = await api.call(API.createTransaction, {
    body: { kind: 'expense', amountCents: 500, category: 'Bar', occurredOn: '2026-01-10' },
  });
  const { rows } = await server.db.query<{ id: string }>(
    `insert into voice_sessions (user_id, conversation_id, model, max_seconds)
     values ($1, $2, 'test', 600) returning id`,
    [user.id, conversationId],
  );
  const command = await server.db.query<{ id: string }>(
    `insert into device_commands (user_id, kind, args, expires_at)
     values ($1, 'contacts.search', '{}', now() + interval '1 hour') returning id`,
    [user.id],
  );
  const document = await server.db.query<{ id: string }>(
    `insert into documents (user_id, name, mime_type, size, status, content)
     values ($1, 'note.txt', 'text/plain', 4, 'ready', 'Note') returning id`,
    [user.id],
  );
  const approval = await server.db.query<{ id: string }>(
    `insert into approvals (user_id, run_id, conversation_id, agent_id, call_id, position,
       tool, tool_title, risk, reason, summary, args, grant_scopes, expires_at)
     values ($1, $2, $3, 'personal', 'c1', 0, 'email_send', 'Invia email', 'sensitive',
       'sensitive_action', 'Invia', '{}', '{}', now() + interval '1 hour') returning id`,
    [user.id, runId, conversationId],
  );
  const appointment = await api.call(API.createAppointment, {
    body: {
      title: 'Dentista',
      startsAt: '2030-01-10T09:00:00.000Z',
      endsAt: '2030-01-10T10:00:00.000Z',
      repeat: 'daily',
    },
  });
  const note = await api.call(API.createNote, { body: { text: 'Idee per il salotto' } });
  const search = await server.db.query<{ id: string }>(
    `insert into searches (user_id, conversation_id, query, answer)
     values ($1, $2, 'orari del museo', 'Apre alle 9') returning id`,
    [user.id, conversationId],
  );
  const image = await server.container.images.upload(user.id, { name: 'gatto.png', data: png() });
  const task = await createTask(server, computer, conversationId);
  const question = await createQuestion(server, computer);
  const sessions = await api.call(API.listSessions);
  await server.idle();
  const first = (result: { rows: { id: string }[] }) => result.rows[0]?.id ?? '';
  return {
    sessions: sessions.items[0]?.id ?? '',
    conversations: conversationId,
    runs: runId,
    approvals: first(approval),
    memories: memory.id,
    projects: project.id,
    todos: todo.id,
    goals: goal.id,
    automations: automation.automation.id,
    agents: agent.id,
    documents: first(document),
    images: image.id,
    appointments: appointment.id,
    notes: note.id,
    searches: first(search),
    'finance/transactions': transaction.id,
    'voice/sessions': rows[0]?.id ?? '',
    'device-commands': first(command),
    computers: computer.id,
    'computer-tasks': task,
    'computer/tasks': task,
    'computer/requests': question,
  };
}

/** The part of the path that says what an endpoint is about, such as `todos`. */
export const areaOf = ({ path }: Endpoint) => /^\/v1\/(.+?)\/:id/.exec(path)?.[1] ?? '';

/** The address of an endpoint, about one object. */
export function pathOf(endpoint: Endpoint, id: string): string {
  return endpoint.path
    .replace(':id', id)
    .replace(':name', 'todo_list')
    .replace(':scope', 'web:read')
    .replace(':provider', 'device')
    .replace(':model', 'voice');
}
