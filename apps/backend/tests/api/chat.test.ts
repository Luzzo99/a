import { randomUUID } from 'node:crypto';
import { AppError } from '@jarvis/shared';
import { API, type RunEvent, type UserEvent } from '@jarvis/types';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { codeOf, eventually } from '../support/errors';
import { answerOf, Harness, type TestUser } from '../support/harness';
import { callTool, textIn } from '../support/model';

let server: Harness;
let user: TestUser;
beforeAll(async () => {
  server = await Harness.start();
  user = await server.signUp();
});
afterEach(async () => {
  server.model.reset();
  await server.idle();
});
afterAll(() => server.close());

const newConversation = async (owner = user) =>
  (await owner.api.call(API.createConversation, { body: {} })).id;
const messagesOf = async (id: string, owner = user) =>
  (await owner.api.call(API.listMessages, { params: { id }, query: {} })).items;
const typesOf = (events: RunEvent[]) => events.map((event) => event.type);

/** Sends without waiting for the end: returns the events as they arrive. */
function sendInBackground(id: string, content: string, signal?: AbortSignal) {
  const events: RunEvent[] = [];
  const done = user.api.stream(
    API.sendMessage,
    (event) => events.push(event),
    { params: { id }, body: { content } },
    signal ? { signal } : undefined,
  );
  return { events, done };
}

describe('an answer', () => {
  it('arrives a piece at a time and is saved', async () => {
    server.model.reply('Certo, ecco **tre idee** per la cena: pasta, zuppa e frittata.');
    const { events, conversationId, last } = await server.say(user, 'Idee per cena?');

    expect(events[0]).toMatchObject({
      type: 'run.started',
      agentId: 'personal',
      userMessage: { role: 'user', content: 'Idee per cena?' },
    });
    const message = answerOf(last);
    let text = '';
    for (const event of events) {
      if (event.type === 'run.snapshot') text = event.text;
      if (event.type === 'run.delta') {
        expect(event.offset).toBe(text.length);
        text += event.text;
      }
    }
    expect(text).toBe(message.content);
    expect(message.content).toContain('**tre idee**');
    expect((await messagesOf(conversationId)).map((item) => item.role)).toEqual([
      'assistant',
      'user',
    ]);
  });

  it('knows what was said before, who is speaking and what time it is there', async () => {
    const rosa = await server.signUp({ displayName: 'Rosa', timezone: 'Asia/Tokyo' });
    const { conversationId } = await server.say(rosa, 'Il mio gatto si chiama Oliver');
    await server.say(rosa, 'Come si chiama il mio gatto?', conversationId);
    const request = server.model.agentRequests.at(-1);
    expect(request?.system).toContain('Rosa');
    expect(request?.system).toContain('Asia/Tokyo');
    const said = request?.messages.map((message) => textIn(request, message)).join('\n');
    expect(said).toContain('Il mio gatto si chiama Oliver');
    expect(request?.messages.at(-1)?.content).toBe('Come si chiama il mio gatto?');
    // The provider receives a pseudonym, never the identity of the person.
    expect(JSON.stringify(request)).not.toContain(rosa.user.email);
    expect(request?.userRef).toMatch(/^[\w-]{16,}$/);
    expect(request?.userRef).not.toContain(rosa.user.id);
  });

  it('gives the conversation a title and shows it in the list', async () => {
    server.model.structured('conversation_title', () => ({ title: '"Cena di stasera"' }));
    const { conversationId } = await server.say(user, 'Che cosa cucino stasera?');
    await server.idle();
    const { items } = await user.api.call(API.listConversations, { query: {} });
    const conversation = items.find((item) => item.id === conversationId);
    expect(conversation?.title).toContain('Cena di stasera');
    expect(conversation?.lastMessagePreview).toContain('Ho ricevuto');
    expect(items[0]?.id).toBe(conversationId);
  });

  it('uses the tools and shows what it does', async () => {
    server.model.reply(callTool('todo_create', { title: 'Chiamare Lucia' }), 'Fatto.');
    const { events, last } = await server.say(user, 'Ricordami di chiamare Lucia');
    const activities = events.filter((event) => event.type === 'run.tool');
    expect(activities.map((event) => event.activity.status)).toEqual(['running', 'completed']);
    expect(answerOf(last).activities).toMatchObject([
      { tool: 'todo_create', status: 'completed', summary: expect.stringContaining('Lucia') },
    ]);
    const { items } = await user.api.call(API.listTodos, { query: {} });
    expect(items.map((todo) => todo.title)).toContain('Chiamare Lucia');
    // The model read the result of the tool before it answered.
    const results = server.model.agentRequests.at(-1)?.messages.at(-1);
    expect(results).toMatchObject({ role: 'tool', toolName: 'todo_create' });
  });

  it('tells the model about its mistakes instead of failing', async () => {
    server.model.reply(
      callTool('strumento_inventato', {}, 'a'),
      callTool('todo_create', { titolo: 'chiave sbagliata' }, 'b'),
      { toolCalls: [{ id: 'c', name: 'todo_create', arguments: '{rotto' }] },
      'Mi correggo.',
    );
    const { last } = await server.say(user, 'Fai qualcosa di strano');
    expect(answerOf(last).content).toContain('Mi correggo');
    const outputs = server.model.agentRequests
      .at(-1)
      ?.messages.filter((message) => message.role === 'tool')
      .map((message) => String(message.content));
    expect(outputs).toHaveLength(3);
    expect(outputs?.[0]).toContain('non esiste');
    expect(outputs?.[1]).toContain('argomenti non validi');
    expect(outputs?.[2]).toContain('argomenti non validi');
  });
});

describe('sending', () => {
  it('does not duplicate a message sent again after a lost answer', async () => {
    const id = await newConversation();
    const body = { content: 'Una volta sola', clientMessageId: randomUUID() };
    const runs = new Set<string>();
    const send = () =>
      user.api.stream(API.sendMessage, (event) => runs.add(event.runId), { params: { id }, body });
    await Promise.all([send(), send()]);
    await send();
    expect(runs.size).toBe(1);
    expect(await messagesOf(id)).toHaveLength(2);
  });

  it('refuses a second question while the first is being answered', async () => {
    const held = server.model.hold();
    const id = await newConversation();
    const first = sendInBackground(id, 'Prima');
    await held.started;
    expect(await codeOf(server.say(user, 'Seconda', id))).toBe('conflict');
    expect(await user.api.call(API.getActiveRun, { params: { id } })).toMatchObject({
      run: { status: 'running' },
    });
    held.release();
    await first.done;
    expect(await user.api.call(API.getActiveRun, { params: { id } })).toEqual({ run: null });
    expect(await messagesOf(id)).toHaveLength(2);
  });

  it('refuses an empty message, one too long and one for a conversation that does not exist', async () => {
    const id = await newConversation();
    expect(await codeOf(server.say(user, '   ', id))).toBe('validation_error');
    expect(await codeOf(server.say(user, 'x'.repeat(16_001), id))).toBe('validation_error');
    expect(await codeOf(server.say(user, 'Ciao', randomUUID()))).toBe('not_found');
  });

  it('stops when the daily budget is over', async () => {
    const own = await Harness.start({ env: { FREE_DAILY_TOKENS: '1000' } });
    const spender = await own.signUp();
    await own.say(spender, 'Prima domanda');
    await own.container.usage.recordTokens(spender.user.id, {
      inputTokens: 1_000,
      cachedInputTokens: 0,
      outputTokens: 0,
    });
    expect(await codeOf(own.say(spender, 'Seconda'))).toBe('quota_exceeded');
    const usage = await spender.api.call(API.getUsage);
    expect(usage.tokens.used).toBeGreaterThan(usage.tokens.limit);
    own.clock.advance(24 * 3_600_000);
    const renewed = await own.client().call(API.refresh, {
      body: { refreshToken: spender.tokens.refreshToken },
    });
    const { last } = await own.say(own.asUser(renewed), 'Domani si ricomincia');
    expect(last.type).toBe('run.completed');
    await own.close();
  });
});

describe('interrupting', () => {
  it('stops the answer and keeps what was already written', async () => {
    const held = server.model.hold('Ecco la prima parte');
    const id = await newConversation();
    const { events, done } = sendInBackground(id, 'Racconta');
    await held.started;
    await eventually(() => expect(typesOf(events)).toContain('run.delta'));
    await user.api.call(API.cancelRun, { params: { id: events[0]?.runId ?? '' } });
    await done;
    expect(events.at(-1)?.type).toBe('run.cancelled');
    const [answer] = await messagesOf(id);
    expect(answer?.content).toBe('Ecco la prima parte\n\n(Risposta interrotta)');

    const next = await server.say(user, 'Va bene così', id);
    expect(next.last.type).toBe('run.completed');
  });

  it('is harmless once the answer is over', async () => {
    const { runId } = await server.say(user, 'Ciao');
    await user.api.call(API.cancelRun, { params: { id: runId } });
    const events: RunEvent[] = [];
    await user.api.stream(API.watchRun, (event) => events.push(event), { params: { id: runId } });
    expect(events.at(-1)?.type).toBe('run.completed');
  });
});

describe('when something goes wrong', () => {
  it('explains the failure and lets the user try again', async () => {
    server.model.reply({
      error: new AppError('ai_refused', 'Richiesta rifiutata dal servizio AI'),
    });
    const failed = await server.say(user, 'Domanda difficile');
    expect(failed.last).toMatchObject({
      type: 'run.failed',
      error: { code: 'ai_refused', message: 'Richiesta rifiutata dal servizio AI' },
    });

    server.model.reply('Adesso sì.');
    const events: RunEvent[] = [];
    await user.api.stream(API.retryRun, (event) => events.push(event), {
      params: { id: failed.runId },
    });
    expect(events[0]).toMatchObject({ type: 'run.started', userMessage: null });
    expect(answerOf(events.at(-1) as RunEvent).content).toBe('Adesso sì.');
    // The question is not repeated.
    expect(await messagesOf(failed.conversationId)).toHaveLength(2);

    // Asked again by a phone that has not heard the answer, it is not done twice.
    const again: RunEvent[] = [];
    const input = { params: { id: failed.runId } };
    await user.api.stream(API.retryRun, (event) => again.push(event), input);
    expect(typesOf(again)).toEqual(['run.started', 'run.snapshot', 'run.completed']);
    expect(again[0]?.runId).toBe(events[0]?.runId);

    await server.say(user, 'Andiamo avanti', failed.conversationId);
    expect(await codeOf(user.api.stream(API.retryRun, () => undefined, input))).toBe('conflict');
  });

  it('hides the detail of an unexpected error', async () => {
    server.model.reply(
      ...Array.from({ length: 40 }, () => ({ error: new Error('password=segreta') })),
    );
    const { last } = await server.say(user, 'Rompiti');
    expect(last).toMatchObject({ type: 'run.failed', error: { code: 'internal_error' } });
    expect(JSON.stringify(last)).not.toContain('segreta');
    expect(server.takeErrors().join()).toContain('run failed');
  });

  it('recovers alone from a momentary error of the AI service', async () => {
    server.model.reply(
      { error: new AppError('ai_unavailable', 'Servizio occupato') },
      'Eccomi di nuovo.',
    );
    const { last } = await server.say(user, 'Ci sei?');
    expect(answerOf(last).content).toBe('Eccomi di nuovo.');
  });

  it('goes on when the phone loses the connection, and the phone finds everything later', async () => {
    const held = server.model.hold('Lavoro lungo');
    const id = await newConversation();
    const phone = new AbortController();
    const { events, done } = sendInBackground(id, 'Fai una cosa lunga', phone.signal);
    await held.started;
    await eventually(() => expect(typesOf(events)).toContain('run.delta'));
    phone.abort();
    await done;
    const runId = events[0]?.runId ?? '';

    // It comes back in the middle: first what has been written so far, then the rest.
    const again: RunEvent[] = [];
    const watching = user.api.stream(API.watchRun, (event) => again.push(event), {
      params: { id: runId },
    });
    await eventually(() => expect(again).toHaveLength(1));
    expect(again[0]).toMatchObject({
      type: 'run.snapshot',
      status: 'running',
      text: 'Lavoro lungo',
    });
    held.release();
    await watching;
    expect(again.find((event) => event.type === 'run.delta')).toMatchObject({
      offset: 'Lavoro lungo'.length,
      text: ' e ho finito.',
    });
    expect(answerOf(again.at(-1) as RunEvent).content).toBe('Lavoro lungo e ho finito.');

    // And also when everything is already over.
    const late: RunEvent[] = [];
    await user.api.stream(API.watchRun, (event) => late.push(event), { params: { id: runId } });
    expect(typesOf(late)).toEqual(['run.snapshot', 'run.completed']);
  });

  it('can be asked for how things are, without waiting for the rest', async () => {
    const held = server.model.hold('Lavoro lungo');
    const id = await newConversation();
    const now = { live: false };
    const body = { content: 'Fai una cosa lunga', clientMessageId: randomUUID() };
    const send = async () => {
      const events: RunEvent[] = [];
      const input = { params: { id }, query: now, body };
      await user.api.stream(API.sendMessage, (event) => events.push(event), input);
      return events;
    };
    const [started, snapshot, ...more] = await send();
    expect([started?.type, snapshot?.type, more.length]).toEqual([
      'run.started',
      'run.snapshot',
      0,
    ]);
    await held.started;

    const params = { id: started?.runId ?? '' };
    const look = async () => {
      const events: RunEvent[] = [];
      await user.api.stream(API.watchRun, (event) => events.push(event), { params, query: now });
      return events;
    };
    await eventually(async () =>
      expect(await look()).toMatchObject([
        { type: 'run.snapshot', status: 'running', text: 'Lavoro lungo' },
      ]),
    );
    // Sent again by who does not know whether it has arrived: it is the same message.
    expect(typesOf(await send())).toEqual(['run.started', 'run.snapshot']);
    held.release();
    await server.idle();
    expect(answerOf((await look()).at(-1) as RunEvent).content).toBe('Lavoro lungo e ho finito.');
    expect(await messagesOf(id)).toHaveLength(2);
  });

  it('continues on another server without repeating what was done', async () => {
    const own = await Harness.start({ workers: false });
    const person = await own.signUp();
    const conversation = await person.api.call(API.createConversation, { body: {} });
    // As left by a server that died after creating the to-do and before saving that it had.
    const { run } = await own.container.chat.send(
      (await own.container.auth.authenticate(person.tokens.accessToken)).user,
      conversation.id,
      { content: 'Aggiungi il pane e il latte' },
    );
    const done = { id: 'uno', name: 'todo_create', arguments: '{"title":"Pane"}' };
    const doubtful = { id: 'due', name: 'todo_create', arguments: '{"title":"Latte"}' };
    const state = {
      messages: [
        { role: 'user', content: 'Aggiungi il pane e il latte' },
        { role: 'assistant', content: '', toolCalls: [done, doubtful] },
      ],
      pending: [done, doubtful],
      steps: 1,
      text: '',
      untrustedSources: [],
      usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 },
    };
    await own.db.query(
      `update agent_runs set status = 'running', executor = gen_random_uuid(), state = $2 where id = $1`,
      [run.id, JSON.stringify(state)],
    );
    await own.db.query(
      `insert into tool_executions (run_id, call_id, user_id, tool, status, output)
       values ($1, 'uno', $2, 'todo_create', 'completed', 'Creata: Pane'),
              ($1, 'due', $2, 'todo_create', 'started', null)`,
      [run.id, person.user.id],
    );
    own.model.reply('Il pane c’è, controlla il latte.');
    own.container.jobs.start();
    await own.idle();
    const events: RunEvent[] = [];
    await person.api.stream(API.watchRun, (event) => events.push(event), {
      params: { id: run.id },
    });
    expect(answerOf(events.at(-1) as RunEvent).content).toContain('controlla il latte');
    const outputs = own.model.agentRequests[0]?.messages.filter((item) => item.role === 'tool');
    expect(outputs?.[0]?.content).toBe('Creata: Pane');
    expect(outputs?.[1]?.content).toContain('non si sa se');
    expect((await person.api.call(API.listTodos, { query: {} })).items).toEqual([]);
    await own.close();
  });
});

describe('conversations', () => {
  it('are renamed, archived, brought back by a new message and deleted', async () => {
    const owner = await server.signUp();
    const { conversationId: id } = await server.say(owner, 'Ciao');
    await server.idle();
    const list = async (archived = false) =>
      (await owner.api.call(API.listConversations, { query: { archived } })).items.map(
        (item) => item.id,
      );
    const renamed = await owner.api.call(API.updateConversation, {
      params: { id },
      body: { title: 'La mia', archived: true },
    });
    expect(renamed).toMatchObject({ title: 'La mia', archived: true });
    expect(await list()).toEqual([]);
    expect(await list(true)).toEqual([id]);

    await server.say(owner, 'Riapriamola', id);
    await server.idle();
    expect(await list()).toEqual([id]);
    // The title chosen by the user stays.
    expect((await owner.api.call(API.getConversation, { params: { id } })).title).toBe('La mia');

    await owner.api.call(API.deleteConversation, { params: { id } });
    expect(await list()).toEqual([]);
    expect(await codeOf(owner.api.call(API.getConversation, { params: { id } }))).toBe('not_found');
  });

  it('can be deleted while an answer is being written', async () => {
    const held = server.model.hold();
    const id = await newConversation();
    const { events, done } = sendInBackground(id, 'Scrivi');
    await held.started;
    await user.api.call(API.deleteConversation, { params: { id } });
    await done;
    expect(['run.cancelled', 'run.failed']).toContain(events.at(-1)?.type);
    await server.idle();
    expect(await codeOf(user.api.call(API.getConversation, { params: { id } }))).toBe('not_found');
  });

  it('are listed a page at a time without gaps or repetitions', async () => {
    const owner = await server.signUp();
    const created: string[] = [];
    for (let index = 0; index < 7; index += 1) created.unshift(await newConversation(owner));
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await owner.api.call(API.listConversations, {
        query: { limit: 3, ...(cursor ? { cursor } : {}) },
      });
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(seen).toEqual(created);
  });

  it('can be searched, also with accents and unfinished words', async () => {
    const owner = await server.signUp();
    await server.say(owner, 'Domenica vado a Perù con Niccolò a vedere il Machu Picchu');
    await server.say(owner, 'Compra il detersivo');
    const search = async (q: string) =>
      (await owner.api.call(API.searchMessages, { query: { q } })).items.filter(
        (item) => item.role === 'user',
      );
    expect(await search('niccolo')).toHaveLength(1);
    expect((await search('machu'))[0]?.snippet).toContain('Machu');
    expect(await search('parola inesistente')).toEqual([]);
    expect(await search(`'; drop table messages; --`)).toEqual([]);
    expect(await search('%')).toEqual([]);
  });

  it('belong to an agent chosen at the beginning', async () => {
    const conversation = await user.api.call(API.createConversation, {
      body: { agentId: 'finance' },
    });
    const { events } = await server.say(user, 'Quanto ho speso?', conversation.id);
    expect(events[0]).toMatchObject({ type: 'run.started', agentId: 'finance' });
    const tools = server.model.agentRequests.at(-1)?.tools?.map((tool) => tool.name);
    expect(tools).toContain('finance_summary');
    expect(tools).not.toContain('home_control');
    const unknown = user.api.call(API.createConversation, { body: { agentId: 'inesistente' } });
    expect(await codeOf(unknown)).toBe('not_found');
  });
});

describe('live updates', () => {
  it('reach every device of the user and nobody else', async () => {
    const [mine, others]: [UserEvent[], UserEvent[]] = [[], []];
    const stranger = await server.signUp();
    const stop = new AbortController();
    const watching = [
      user.api.stream(API.watchEvents, (event) => mine.push(event), undefined, stop),
      stranger.api.stream(API.watchEvents, (event) => others.push(event), undefined, stop),
    ];
    const connected = { type: 'connected' } as const;
    await eventually(() => expect([mine, others]).toEqual([[connected], [connected]]));
    const { runId, conversationId } = await server.say(user, 'Ciao');
    const updated = { type: 'run.updated', runId, conversationId } as const;
    // The title and what JARVIS learns come later.
    const known = { type: 'conversation.updated', conversationId } as const;
    await eventually(() =>
      expect(mine).toEqual([
        connected,
        { ...updated, status: 'running' },
        { ...updated, status: 'completed' },
        known,
        known,
      ]),
    );
    expect(others).toEqual([connected]);
    stop.abort();
    await Promise.all(watching);
  });
});
