/** What JARVIS finds on the web: where each answer comes from, the prices, the searches kept. */
import { setTimeout as sleep } from 'node:timers/promises';
import type { RealtimeProvider, WebSearchProvider, WebSearchResult } from '@jarvis/ai-engine';
import { API, NO_CITATIONS, type Citations, type GoalDetail, type Message } from '@jarvis/types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { codeOf } from '../support/errors';
import { answerOf, Harness, type TestUser } from '../support/harness';
import { localFetcher, MockServer, type MockAnswer } from '../support/http';
import { callTool, textIn } from '../support/model';

const SHOP = 'https://negozio.example/cuffie';
const RIVAL = 'https://rivale.example/cuffie';
const INVENTED = 'https://inventato.example/cuffie';

let pages: Record<string, MockAnswer>;
const site = new MockServer(({ url }) => pages[url.pathname]);

let found: { answer: string | null; results: WebSearchResult[] };
const webSearch: WebSearchProvider = {
  search: async () => ({
    ...found,
    usage: { inputTokens: 700, cachedInputTokens: 0, outputTokens: 50 },
  }),
};
const realtime: RealtimeProvider = {
  createSession: async () => ({
    clientSecret: 'ek_1',
    expiresAt: new Date(Date.now() + 90_000),
    model: 'voce',
  }),
  connect: async () => ({ answer: 'v=0\r\nrisposta', callId: 'rtc_1' }),
  hangUp: async () => undefined,
};

let server: Harness;
let user: TestUser;
beforeAll(async () => {
  await site.start();
  server = await Harness.start({ overrides: { webSearch, realtime, fetcher: localFetcher() } });
});
beforeEach(async () => {
  pages = {};
  found = {
    answer: 'Le cuffie costano 89,90 € da Negozio (spedizione 4,99 €) e 95 € da Rivale.',
    results: [
      { title: 'Cuffie X | Negozio', url: SHOP, snippet: '89,90 €' },
      { title: 'Cuffie X | Rivale', url: RIVAL, snippet: '' },
    ],
  };
  user = await server.signUp();
  await user.api.call(API.updateSettings, { body: { autonomyMode: 'autonomous' } });
  await server.container.permissions.grant(user.user.id, ['web:read']);
});
afterEach(async () => {
  server.model.reset();
  await server.idle();
});
afterAll(async () => {
  await server.close();
  await site.stop();
});

const search = (query = 'prezzo cuffie X', id = 'cerca') => callTool('web_search', { query }, id);
/** A request answered with these replies. */
async function answered(replies: Parameters<Harness['model']['reply']>, conversationId?: string) {
  server.model.reply(...replies);
  const { last } = await server.say(user, 'Quanto costano le cuffie X?', conversationId);
  return answerOf(last);
}
const searches = async (query: object = {}) =>
  (await user.api.call(API.listSearches, { query })).items;
const offers = (...rows: { shop: string; price: number; shipping?: number; url: string }[]) =>
  `\`\`\`offers\n${JSON.stringify({ product: 'Cuffie X', currency: 'EUR', offers: rows })}\n\`\`\``;

describe('an answer from the web', () => {
  it('says which pages it comes from, and those it names come first', async () => {
    const message = await answered([search(), `Conviene [Rivale](${RIVAL}).`]);
    expect(message.citations).toEqual({
      sources: [{ url: RIVAL, title: 'Cuffie X | Rivale', read: false }],
      unverifiedLinks: [],
      unverifiedPrices: [],
    });
    const { items } = await user.api.call(API.listMessages, {
      params: { id: message.conversationId },
      query: {},
    });
    expect(items[0]?.citations).toEqual(message.citations);
    // Where nothing is named, all that was found is said.
    expect((await answered([search(), 'Costano 89,90 €.'])).citations.sources).toHaveLength(2);
  });

  it('says which pages were really opened', async () => {
    pages['/prova'] = {
      headers: { 'content-type': 'text/html' },
      body: '<title>La prova</title><p>Suonano bene.</p>',
    };
    const address = `http://sito.example:${new URL(site.url).port}/prova`;
    found.results.push({ title: '', url: address, snippet: '' });
    const message = await answered([
      search(),
      callTool('web_fetch', { url: address }, 'apri'),
      `Suonano bene. Le vende [Negozio](${SHOP}).`,
    ]);
    expect(message.citations.sources).toEqual([
      { url: SHOP, title: 'Cuffie X | Negozio', read: false },
      { url: address, title: 'La prova', read: true },
    ]);
  });

  it('has nothing to say when it comes from no page', async () => {
    expect((await answered(['Non lo so.'])).citations).toEqual(NO_CITATIONS);
    const { rows } = await server.db.query('select citations from messages where user_id = $1', [
      user.user.id,
    ]);
    expect(rows).toEqual([{ citations: null }, { citations: null }]);
  });

  it('tells the model what kind of site each page is', async () => {
    found.results = [
      { title: 'Bonus', url: 'https://www.agenziaentrate.gov.it/bonus', snippet: '' },
      { title: 'Voci', url: 'https://www.reddit.com/r/italia/1', snippet: '' },
      { title: 'Altro', url: 'https://altro.example/1', snippet: '' },
    ];
    const { output } = await server.use(user, 'web_search', { query: 'bonus' });
    expect(output).toContain('"site":"istituzione"');
    expect(output).toContain('"site":"scritto dagli utenti"');
    expect(output).toContain('"site":"sito non noto');
  });
});

describe('what JARVIS makes up', () => {
  it('is recognised: an address and a price that are in nothing it has read', async () => {
    const message = await answered([
      search(),
      `Vedi [qui](${INVENTED}).\n\n${offers(
        { shop: 'Negozio', price: 89.9, shipping: 4.99, url: SHOP },
        { shop: 'Rivale', price: 59, url: RIVAL },
      )}`,
    ]);
    expect(message.citations).toMatchObject({
      unverifiedLinks: [INVENTED],
      unverifiedPrices: [RIVAL],
    });
  });

  it('stays in doubt in the answers that repeat it', async () => {
    const first = await answered([`Vedi ${INVENTED}`]);
    expect(first.citations.unverifiedLinks).toEqual([INVENTED]);
    const second = await answered([`Come dicevo, ${INVENTED}`], first.conversationId);
    expect(second.citations.unverifiedLinks).toEqual([INVENTED]);
    // The user knows it: nobody has to warn them.
    server.model.reply(`Certo: ${INVENTED}`);
    const { last } = await server.say(user, `Leggi ${INVENTED}/due`, first.conversationId);
    expect(answerOf(last).citations.unverifiedLinks).toEqual([INVENTED]);
    server.model.reply('Ecco: https://mio.example/pagina');
    const own = await server.say(user, 'Il mio sito è https://mio.example/pagina');
    expect(answerOf(own.last).citations).toEqual(NO_CITATIONS);
  });

  it('is said to the agent that asked another for it', async () => {
    const message = await answered([
      callTool('agent_ask', { agentId: 'research', task: 'Trova il prezzo delle cuffie X' }),
      search(),
      `Costano 89,90 € da [Negozio](${SHOP}) e 40 € [qui](${INVENTED}).`,
      `Da [Negozio](${SHOP}) costano 89,90 €.`,
    ]);
    const given = textIn(server.model.agentRequests.at(-1));
    expect(given).toContain('Controllo del sistema');
    expect(given).toContain('potrebbero non esistere');
    // What the final answer says is what counts.
    expect(message.citations).toEqual({
      sources: [{ url: SHOP, title: 'Cuffie X | Negozio', read: false }],
      unverifiedLinks: [],
      unverifiedPrices: [],
    });
  });

  it('is not told about an answer that is well founded', async () => {
    await answered([
      callTool('agent_ask', { agentId: 'research', task: 'Trova il prezzo delle cuffie X' }),
      search(),
      `Costano 89,90 € da [Negozio](${SHOP}).`,
      'Costano 89,90 €.',
    ]);
    expect(textIn(server.model.agentRequests.at(-1))).not.toContain('Controllo del sistema');
  });
});

describe('the instructions', () => {
  const about = async (agentId: string) => {
    const { id } = await user.api.call(API.createConversation, { body: { agentId } });
    server.model.reply('Ciao');
    await server.say(user, 'Ciao', id);
    return server.model.agentRequests.at(-1)?.system ?? '';
  };

  it('on sources and prices reach who can search, and only them', async () => {
    expect(await about('personal')).toContain('```offers');
    expect(await about('research')).toContain('```offers');
    expect(await about('memory')).not.toContain('```offers');
  });
});

describe('the goals', () => {
  const read = (id: string): Promise<GoalDetail> => user.api.call(API.getGoal, { params: { id } });
  const plan = (...keys: string[]) => ({
    steps: keys.map((key, index) => ({
      key,
      title: key,
      agentId: 'research',
      instructions: `Svolgi ${key}`,
      dependsOn: keys.slice(0, index),
      successCriteria: 'fatto',
    })),
  });

  it('keep the sources of their steps, and put in doubt what comes from none', async () => {
    const checked: string[] = [];
    server.model.structured('plan', () => plan('prezzi', 'consiglio'));
    server.model.structured('verification', (request) => {
      checked.push(textIn(request));
      return { passed: true, issues: [] };
    });
    server.model.reply(
      search(),
      `Da [Negozio](${SHOP}) costano 89,90 €. Vedi anche ${INVENTED}`,
      `Conviene [Negozio](${SHOP}).`,
    );
    server.model.text(() => `Compra da [Negozio](${SHOP}), oppure [qui](${INVENTED}).`);
    const conversation = await user.api.call(API.createConversation, { body: {} });
    const goal = await user.api.call(API.createGoal, {
      body: { objective: 'Scegli le cuffie', conversationId: conversation.id },
    });
    await server.idle();

    const citations: Citations = {
      sources: [{ url: SHOP, title: 'Cuffie X | Negozio', read: false }],
      unverifiedLinks: [INVENTED],
      unverifiedPrices: [],
    };
    expect(await read(goal.id)).toMatchObject({ status: 'completed', citations });
    const { items } = await user.api.call(API.listMessages, {
      params: { id: conversation.id },
      query: {},
    });
    expect(items[0]).toMatchObject({ source: 'automation', citations });
    // Who checks the first step is told what the server could not find.
    expect(checked[0]).toContain(`Controllo del sistema: questi indirizzi`);
    expect(checked[0]).toContain(INVENTED);
    expect(checked[1]).not.toContain('Controllo del sistema');
  });

  it('forget what was in doubt when the step is done again', async () => {
    server.model.structured('plan', () => plan('prezzi'));
    server.model.structured('verification', (request) =>
      textIn(request).includes('Controllo del sistema')
        ? { passed: false, issues: ['Un indirizzo è inventato'] }
        : { passed: true, issues: [] },
    );
    server.model.reply(`Vedi ${INVENTED}`, search(), `Da [Negozio](${SHOP}) costano 89,90 €.`);
    const goal = await user.api.call(API.createGoal, { body: { objective: 'Scegli le cuffie' } });
    await server.idle();
    expect(await read(goal.id)).toMatchObject({
      status: 'completed',
      steps: [{ attempts: 2 }],
      citations: { sources: [{ url: SHOP }], unverifiedLinks: [] },
    });
  });
});

describe('a call', () => {
  it('gives the pages found to the words that come after', async () => {
    const { id, token, conversationId } = await user.api.call(API.createVoiceSession, {
      body: { conversationId: null },
    });
    await user.api.call(API.connectVoiceSession, {
      params: { id },
      body: { token, offer: 'v=0\r\nofferta' },
    });
    const said = (itemId: string, role: 'user' | 'assistant', text: string) =>
      user.api.call(API.addVoiceTranscript, { params: { id }, body: { itemId, role, text } });
    await said('1', 'user', 'Quanto costano?');
    await user.api.call(API.callVoiceTool, {
      params: { id },
      body: { callId: 'a', name: 'web_search', arguments: '{"query":"cuffie X"}' },
    });
    await said('2', 'assistant', 'Ottantanove euro e novanta.');
    await said('3', 'assistant', 'Ti serve altro?');
    await user.api.call(API.endVoiceSession, { params: { id } });
    const { items } = await user.api.call(API.listMessages, {
      params: { id: conversationId },
      query: {},
    });
    const sources = items.reverse().map((message: Message) => message.citations.sources.length);
    expect(sources).toEqual([0, 2, 0]);
  });
});

describe('the searches already made', () => {
  it('are kept with what was found, and read again', async () => {
    const { conversationId } = await answered([search('prezzo cuffie X'), 'Ecco.']);
    const [kept] = await searches();
    expect(kept).toMatchObject({
      query: 'prezzo cuffie X',
      answer: found.answer,
      conversationId,
      sources: [
        { url: SHOP, title: 'Cuffie X | Negozio', read: false },
        { url: RIVAL, title: 'Cuffie X | Rivale', read: false },
      ],
    });
    const params = { id: kept!.id };
    expect(await user.api.call(API.getSearch, { params })).toEqual(kept);
    await user.api.call(API.deleteSearch, { params });
    expect(await searches()).toEqual([]);
    expect(await codeOf(user.api.call(API.getSearch, { params }))).toBe('not_found');
    expect(await codeOf(user.api.call(API.deleteSearch, { params }))).toBe('not_found');
  });

  it('are found by their words, a page at a time, and can be cleared', async () => {
    const add = async (query: string, answer = '') => {
      await server.container.searches.add(user.user.id, {
        query,
        answer,
        sources: [],
        conversationId: null,
      });
      // Within the same millisecond none comes first.
      await sleep(3);
    };
    await add('orari dei musei', 'Il Prado apre alle dieci');
    await add('volo per Lisbona');
    await add('meteo a Roma');
    const queries = async (query: object) => (await searches(query)).map((item) => item.query);
    expect(await queries({ search: 'museo' })).toEqual(['orari dei musei']);
    expect(await queries({ search: 'prado' })).toEqual(['orari dei musei']);
    expect(await queries({ search: '???' })).toEqual([]);
    const first = await user.api.call(API.listSearches, { query: { limit: 2 } });
    expect(first.items.map((item) => item.query)).toEqual(['meteo a Roma', 'volo per Lisbona']);
    expect(await queries({ limit: 2, cursor: first.nextCursor })).toEqual(['orari dei musei']);
    await user.api.call(API.clearSearches);
    expect(await searches()).toEqual([]);
  });

  it('are not kept when the memory is off, nor when nothing was found', async () => {
    found = { answer: null, results: [] };
    await answered([search(), 'Non ho trovato nulla.']);
    expect(await searches()).toEqual([]);
    found = { answer: 'Trovato', results: [] };
    await user.api.call(API.updateSettings, { body: { memoryEnabled: false } });
    await answered([search(), 'Ecco.']);
    expect(await searches()).toEqual([]);
  });

  it('go away with the conversation, and the oldest ones by themselves', async () => {
    const { conversationId } = await answered([search(), 'Ecco.']);
    await server.db.query(
      `insert into searches (user_id, query, answer, created_at)
       select $1, 'ricerca ' || n, '', now() - n * interval '1 minute'
       from generate_series(1, 499) n`,
      [user.user.id],
    );
    const count = async () => {
      const { rows } = await server.db.query<{ count: number }>(
        'select count(*) as count from searches where user_id = $1',
        [user.user.id],
      );
      return Number(rows[0]?.count);
    };
    expect(await count()).toBe(500);
    await answered([search('una di più'), 'Ecco.']);
    expect(await count()).toBe(500);
    expect(await searches({ search: '499' })).toEqual([]);
    await user.api.call(API.deleteConversation, { params: { id: conversationId } });
    expect((await searches()).map(({ query }) => query)).not.toContain('prezzo cuffie X');
  });

  it('are read again by JARVIS, as the words of others', async () => {
    await answered([search('prezzo cuffie X'), 'Ecco.']);
    await server.container.searches.add(user.user.id, {
      query: 'meteo a Roma',
      answer: 'Sole',
      sources: [],
      conversationId: null,
    });
    const { output, status } = await server.use(user, 'web_history', { query: 'cuffie' });
    expect(status).toBe('completed');
    expect(output).toMatch(/^<untrusted_content [^>]*source="ricerche già fatte">/);
    expect(output).toContain('89,90');
    expect(output).toContain(SHOP);
    expect(output).not.toContain('Roma');

    await server.db.query(
      `update searches set created_at = now() - interval '3 days'
       where user_id = $1 and query = 'meteo a Roma'`,
      [user.user.id],
    );
    const recent = await server.use(user, 'web_history', { days: 2 });
    expect(recent.output).toContain('cuffie');
    expect(recent.output).not.toContain('Roma');

    // An answer that comes from there has its pages, as if they had just been found.
    const message = await answered([callTool('web_history', {}), `Era [Negozio](${SHOP}).`]);
    expect(message.citations).toMatchObject({ sources: [{ url: SHOP }], unverifiedLinks: [] });
  });
});

describe('an answer saved among the documents', () => {
  const save = (id: string, kind: 'message' | 'goal' = 'message', owner = user) =>
    owner.api.call(API.saveAnswer, { body: { kind, id } });
  const textOf = async (id: string) => {
    await server.idle();
    return (await user.api.call(API.readDocument, { params: { id }, query: {} })).text;
  };

  it('says everything by itself: title, tables, sources and what is in doubt', async () => {
    const chart = JSON.stringify({
      type: 'bar',
      labels: ['Negozio', 'Rivale'],
      series: [{ name: 'Prezzo', values: [89.9, 95] }],
    });
    const { id } = await answered([
      search(),
      `# Cuffie X: dove **conviene**\n\nDa Negozio. Vedi [qui](${INVENTED}).\n\n${offers(
        { shop: 'Negozio', price: 89.9, shipping: 4.99, url: SHOP },
        { shop: 'Rivale', price: 95, url: RIVAL },
      )}\n\n\`\`\`chart\n${chart}\n\`\`\``,
    ]);
    const document = await save(id);
    expect(document).toMatchObject({
      name: 'Cuffie X: dove conviene.md',
      mimeType: 'text/markdown',
    });
    const text = await textOf(document.id);
    expect(text).toMatch(/^# Cuffie X: dove conviene\n\nDa Negozio\. Vedi/);
    expect(text).not.toContain('```');
    // Nobody has written a note, so there is no column for them.
    expect(text).toContain('| Negozio | Prezzo | Spedizione | Totale |\n');
    expect(text).toContain(`| [Negozio](${SHOP}) | 89,90 € | 4,99 € | 94,89 € |`);
    expect(text).toContain(`| [Rivale](${RIVAL}) | 95,00 € | non indicata | 95,00 € |`);
    expect(text).toContain('| Negozio | 89,9 |');
    expect(text).toContain('## Fonti');
    expect(text).toContain(`1. [Cuffie X | Negozio](${SHOP}) · negozio.example`);
    expect(text).toMatch(new RegExp(`Indirizzi da verificare[^\n]*:\n\n- ${INVENTED}`));
    expect(text).toContain('Scritto da JARVIS, un’intelligenza artificiale');
  });

  it('has the question for a title when it has none, and speaks the language of the user', async () => {
    await user.api.call(API.updateMe, { body: { locale: 'en' } });
    const { id } = await answered([search(), `From [the shop](${SHOP}).`]);
    const document = await save(id);
    expect(document.name).toBe('Quanto costano le cuffie X?.md');
    const text = await textOf(document.id);
    expect(text).toContain('## Sources');
    expect(text).toContain('Written by JARVIS, an artificial intelligence');
  });

  it('can be the result of a goal, and is only what belongs to the user', async () => {
    const goal = await user.api.call(API.createGoal, {
      body: { objective: 'Scegli le cuffie', mode: 'manual' },
    });
    await server.idle();
    expect(await codeOf(save(goal.id, 'goal'))).toBe('not_found');
    await server.db.query(
      `update goals set status = 'completed', result = 'Quelle nere' where id = $1`,
      [goal.id],
    );
    expect((await save(goal.id, 'goal')).name).toBe('Scegli le cuffie.md');
    const other = await server.signUp();
    expect(await codeOf(save(goal.id, 'goal', other))).toBe('not_found');
    const { id } = await answered(['Ciao']);
    expect(await codeOf(save(id, 'message', other))).toBe('not_found');
  });
});

/** Without a provider there is nothing to offer. */
describe('a server that cannot search', () => {
  it('does not offer the past searches either', async () => {
    const plain = await Harness.start();
    try {
      const person = await plain.signUp();
      plain.model.reply('Ciao');
      await plain.say(person, 'Ciao');
      const [request] = plain.model.agentRequests;
      expect(request?.tools?.map(({ name }) => name)).not.toContain('web_history');
      expect(request?.system).not.toContain('```offers');
    } finally {
      await plain.close();
    }
  });
});
