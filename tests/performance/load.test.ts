/**
 * Many people at once on the compiled server, with real PostgreSQL and Redis: see docs/TESTING.md.
 * The AI is the demo one, so the times are those of JARVIS and not of the model.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { HashEmbeddingModel } from '@jarvis/ai-engine';
import { API, type RunEvent } from '@jarvis/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Timings } from '../support/measure';
import { CompiledServer, type Person } from '../support/server';

let server: CompiledServer;
beforeAll(async () => {
  if (!process.env.TEST_DATABASE_URL || !process.env.TEST_REDIS_URL) {
    throw new Error('This test needs TEST_DATABASE_URL and TEST_REDIS_URL');
  }
  server = await CompiledServer.start({
    RATE_LIMIT_PER_MINUTE: '100000',
    FREE_DAILY_TOKENS: '1000000000',
  });
}, 60_000);
afterAll(() => server.stop());

const report = (title: string, text: string) => process.stdout.write(`\n${title}\n${text}\n`);
const signUp = (count: number) => Promise.all(Array.from({ length: count }, () => server.signUp()));

/**
 * Each operation must end within `limit` milliseconds 95 times out of 100. The limits leave room for
 * slow computers, where the tests and the database share the processor with the server.
 */
function expectQuick(timings: Timings, limit: number, slower: Record<string, number> = {}): void {
  for (const name of timings.names) {
    expect(timings.percentile(name, 0.95), name).toBeLessThan(slower[name] ?? limit);
  }
}

/** Sends a message, and measures when the first words arrive. */
async function say(person: Person, id: string, content: string, timings: Timings) {
  const start = performance.now();
  let last: RunEvent | undefined;
  await person.api.stream(
    API.sendMessage,
    (event) => {
      if (event.type === 'run.delta' && last?.type !== 'run.delta') {
        timings.add('chat: prime parole', performance.now() - start);
      }
      last = event;
    },
    { params: { id }, body: { content } },
  );
  expect(last?.type).toBe('run.completed');
}

describe('the server', () => {
  it('stays quick with forty people who never stop', { timeout: 120_000 }, async () => {
    const timings = new Timings();
    const people = await signUp(40);
    const leave = new AbortController();
    const until = performance.now() + 20_000;
    let events = 0;

    const live = async (person: Person) => {
      const { api } = person;
      // The app keeps this channel open for as long as it is on the screen.
      void api
        .stream(API.watchEvents, () => (events += 1), {}, { signal: leave.signal })
        .catch(() => undefined);
      const conversation = await api.call(API.createConversation, { body: {} });
      const params = { id: conversation.id };
      for (let turn = 0; performance.now() < until; turn += 1) {
        await Promise.all([
          timings.time('home', () => api.call(API.getDashboard)),
          timings.time('lista delle chat', () => api.call(API.listConversations, { query: {} })),
        ]);
        const todo = await timings.time('nuova cosa da fare', () =>
          api.call(API.createTodo, { body: { title: `Cosa ${turn}` } }),
        );
        const completed = turn % 2 === 0;
        await timings.time('completare', () =>
          api.call(API.updateTodo, { params: { id: todo.id }, body: { completed } }),
        );
        await timings.time('cose da fare', () => api.call(API.listTodos, { query: {} }));
        // At most thirty messages a minute are accepted from the same person.
        if (turn % 3 === 0) await say(person, params.id, 'Che cosa devo fare oggi?', timings);
        await timings.time('pagina di chat', () =>
          api.call(API.listMessages, { params, query: {} }),
        );
        await sleep(200 + Math.random() * 300);
      }
    };
    await Promise.all(people.map(live));
    const metrics = await server.metrics();
    leave.abort();

    const memory = metrics('process_resident_memory_bytes') / 1024 / 1024;
    const lag = metrics('nodejs_eventloop_lag_p99_seconds') * 1_000;
    report(
      '40 persone insieme per 20 secondi',
      `${timings.toString()}\nmemoria ${memory.toFixed(0)} MB, attesa del processo 99%: ${lag.toFixed(0)} ms, eventi ricevuti: ${events}`,
    );
    expect(events).toBeGreaterThan(people.length);
    expectQuick(timings, 400, { 'chat: prime parole': 800 });
    expect(memory).toBeLessThan(512);
  });

  it('answers two hundred people who write at the same moment', { timeout: 120_000 }, async () => {
    const timings = new Timings();
    const people = await signUp(200);
    const chats = await Promise.all(
      people.map(({ api }) => api.call(API.createConversation, { body: {} })),
    );
    const leave = new AbortController();
    const visitor = people[0]!;
    const visit = async () => {
      while (!leave.signal.aborted) {
        await timings.time('home nel frattempo', () => visitor.api.call(API.getDashboard));
        await sleep(20);
      }
    };
    const visiting = visit();
    await Promise.all(
      people.map((person, index) => say(person, chats[index]!.id, 'Buongiorno!', timings)),
    );
    leave.abort();
    await visiting;
    report('200 messaggi nello stesso momento', String(timings));
    // Nobody waits for the answer of somebody else to end, which takes a second and a half.
    expectQuick(timings, 1_400);
  });

  it('stays quick for who has used it for years', { timeout: 300_000 }, async () => {
    const [person] = (await signUp(1)) as [Person];
    await fill(person.id);
    const timings = new Timings();
    const { api } = person;
    const { items } = await api.call(API.listConversations, { query: {} });
    const params = { id: items[0]?.id ?? '' };
    const year = { from: '2026-01-01', to: '2026-12-31' };
    const topics = ['bolletta della luce', 'viaggio a Lisbona', 'ricetta della nonna'];
    for (let turn = 0; turn < 30; turn += 1) {
      const query = { q: topics[turn % topics.length]! };
      const reads: Record<string, () => Promise<unknown>> = {
        home: () => api.call(API.getDashboard),
        'lista delle chat': () => api.call(API.listConversations, { query: {} }),
        'pagina di chat': () => api.call(API.listMessages, { params, query: {} }),
        'cerca nei messaggi': () => api.call(API.searchMessages, { query }),
        'cerca nei documenti': () => api.call(API.searchDocuments, { query }),
        'cerca nella memoria': () => api.call(API.searchMemories, { query }),
        'lista della memoria': () => api.call(API.listMemories, { query: {} }),
        'riepilogo delle finanze': () => api.call(API.getFinanceSummary, { query: year }),
        registro: () => api.call(API.listAudit, { query: {} }),
      };
      for (const [name, read] of Object.entries(reads)) await timings.time(name, read);
      if (turn % 3 === 0) await say(person, params.id, `Parlami di: ${query.q}`, timings);
    }
    report('Un account con anni di dati', String(timings));
    expectQuick(timings, 400, { 'cerca nei documenti': 1_000, 'chat: prime parole': 800 });
  });
});

/** 400 chats with 20,000 messages, 3,000 memories, 500 documents of 20 pages, 10,000 expenses. */
async function fill(user: string): Promise<void> {
  const db = server.db!;
  const model = new HashEmbeddingModel(1536).id;
  await db.transaction(async (tx) => {
    const text = `(array['Ho pagato la bolletta della luce', 'Prenotare il viaggio a Lisbona',
      'La ricetta della nonna con il basilico', 'Chiamare Anna per il compleanno',
      'La riunione di lunedì è spostata', 'Il treno parte alle otto'])[1 + n % 6]
      || ' numero ' || n`;
    await tx.query(
      `create temporary table samples on commit drop as
       select n, ${text} as text, (
         select array_agg(random() - 0.5)::vector(1536) from generate_series(1, 1536 + n * 0)
       ) as embedding from generate_series(0, 199) as n`,
    );
    await tx.query(
      `with chats as (
         insert into conversations (user_id, agent_id, title, last_message_at, last_message_preview)
         select $1, 'personal', 'Chat ' || n, now() - n * interval '8 hours', 'Va bene'
         from generate_series(1, 400) as n returning id
       )
       insert into messages (conversation_id, user_id, role, content, agent_id, created_at)
       select id, $1, case when n % 2 = 0 then 'user' else 'assistant' end, ${text}, 'personal',
         now() - n * interval '1 minute'
       from chats, generate_series(1, 50) as n`,
      [user],
    );
    await tx.query(
      `insert into memories (user_id, kind, content, source, embedding, embedding_model)
       select $1, 'fact', text || ', ' || turn, 'user', embedding, $2
       from samples, generate_series(1, 15) as turn`,
      [user, model],
    );
    await tx.query(
      `with files as (
         insert into documents (user_id, name, mime_type, size, status, content, chunk_count)
         select $1, 'Documento ' || n, 'text/plain', 50000, 'ready', 'testo', 40
         from generate_series(1, 500) as n returning id
       )
       insert into document_chunks
         (document_id, position, user_id, content, embedding, embedding_model)
       select id, n / 5, $1, repeat(text || '. ', 20), embedding, $2
       from files, samples where n % 5 = 0`,
      [user, model],
    );
    await tx.query(
      `insert into transactions
         (user_id, kind, amount_cents, currency, category, description, occurred_on)
       select $1, 'expense', 100 + n, 'EUR', (array['spesa', 'casa', 'svago', 'viaggi'])[1 + n % 4],
         ${text}, date '2026-12-31' - n % 720
       from generate_series(1, 10000) as n`,
      [user],
    );
  });
  await db.query('vacuum analyze');
}
