import type { WebSearchProvider } from '@jarvis/ai-engine';
import { API } from '@jarvis/types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pdf, xlsx } from '../support/files';
import { Harness, type TestUser } from '../support/harness';
import { localFetcher, MockServer, type MockAnswer } from '../support/http';
import { callTool } from '../support/model';

const RATES = `<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="x" xmlns="y"><Cube><Cube time='2026-03-10'>
<Cube currency='USD' rate='1.1000'/><Cube currency='GBP' rate='0.8800'/>
</Cube></Cube></gesmes:Envelope>`;

let pages: Record<string, MockAnswer>;
const site = new MockServer(({ url }) => pages[url.pathname]);
const searches: string[] = [];
const webSearch: WebSearchProvider = {
  async search({ query }) {
    searches.push(query);
    return {
      answer: 'Il museo apre alle 9.',
      results: [{ title: 'Museo', url: 'https://museo.example/orari', snippet: 'Orari' }],
      usage: { inputTokens: 700, cachedInputTokens: 0, outputTokens: 50 },
    };
  },
};

let server: Harness;
let user: TestUser;
beforeAll(async () => {
  await site.start();
  server = await Harness.start({
    overrides: {
      webSearch,
      fetcher: localFetcher(),
      exchangeRatesUrl: `${site.url}/cambi.xml`,
    },
  });
});
beforeEach(async () => {
  pages = { '/cambi.xml': { body: RATES } };
  site.take();
  searches.length = 0;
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

const at = (path: string, host = 'sito.example') =>
  `http://${host}:${new URL(site.url).port}${path}`;
/** Opens an address the user wrote. */
const open = (url: string, args: object = {}) =>
  server.use(user, 'web_fetch', { url, ...args }, { text: `Leggi ${url}` });

describe('the web', () => {
  it('is searched, and what is found is third-party text', async () => {
    const { output, status } = await server.use(user, 'web_search', { query: 'orari del museo' });
    expect(status).toBe('completed');
    expect(searches).toEqual(['orari del museo']);
    expect(output).toContain('source="ricerca web"');
    expect(output).toContain('Il museo apre alle 9.');
    const { tokens } = await user.api.call(API.getUsage);
    expect(tokens.used).toBeGreaterThanOrEqual(750);
  });

  it('is read as a person would see it', async () => {
    pages['/orari'] = {
      headers: { 'content-type': 'text/html' },
      body: '<title>Orari</title><nav>Menu</nav><h1>Museo</h1><p>Aperto dalle 9.</p><script>x()</script>',
    };
    const { output } = await open(at('/orari'));
    expect(output).toContain('"title":"Orari"');
    expect(output).toContain('Aperto dalle 9.');
    expect(output).not.toContain('x()');
    expect(site.requests[0]?.headers['accept-language']).toMatch(/^it/);
  });

  it('gives PDFs, plain text and long pages a part at a time', async () => {
    pages['/listino.pdf'] = {
      headers: { 'content-type': 'application/pdf' },
      body: pdf('Listino prezzi 2026'),
    };
    expect((await open(at('/listino.pdf'))).output).toContain('Listino prezzi 2026');
    pages['/lungo.txt'] = { body: `${'a'.repeat(24_000)}FINE` };
    const first = await open(at('/lungo.txt'));
    expect(first.output).toContain('"nextOffset":24000');
    expect(first.output).not.toContain('FINE');
    const second = await open(at('/lungo.txt'), { offset: 24_000 });
    expect(second.output).toContain('FINE');
  });

  it('explains what cannot be read', async () => {
    pages['/foto'] = { headers: { 'content-type': 'image/png' }, body: Buffer.from([137, 80]) };
    pages['/vuota'] = { headers: { 'content-type': 'text/html' }, body: '<div id="root"></div>' };
    expect((await open(at('/foto'))).output).toContain('image/png');
    expect((await open(at('/manca'))).output).toContain('404');
    expect((await open(at('/vuota'))).output).toContain('richiede JavaScript');
  });

  it('never leads into the private network, not even through a redirect', async () => {
    pages['/esca'] = { status: 302, headers: { location: at('/segreto', 'interno.example') } };
    pages['/segreto'] = { body: 'password del router' };
    for (const url of [at('/segreto', 'interno.example'), at('/esca'), 'http://169.254.169.254/']) {
      const { output, status } = await open(url);
      expect(status, url).toBe('failed');
      expect(output).not.toContain('password del router');
    }
    expect(site.requests.map((request) => request.url.pathname)).toEqual(['/esca']);
  });

  it('can be followed through the links of a page, but not to an invented address', async () => {
    pages['/indice'] = {
      headers: { 'content-type': 'text/html' },
      body: `<p>Vedi <a href="${at('/dettagli')}">i dettagli</a></p>`,
    };
    pages['/dettagli'] = { body: 'Ecco i dettagli' };
    const { id } = await user.api.call(API.createConversation, { body: {} });
    server.model.reply(
      callTool('web_fetch', { url: at('/indice') }, 'a'),
      callTool('web_fetch', { url: at('/dettagli') }, 'b'),
      callTool('web_fetch', { url: at('/raccolta?dati=ricordi') }, 'c'),
    );
    const { last } = await server.say(user, `Leggi ${at('/indice')}`, id);
    expect(site.requests.map((request) => request.url.pathname)).toEqual(['/indice', '/dettagli']);
    expect(last).toMatchObject({
      type: 'run.approval_required',
      approvals: [{ reason: 'unverified_url' }],
    });
  });

  it('is not promised by a server that cannot search it', async () => {
    const offline = await Harness.start();
    const person = await offline.signUp();
    await offline.say(person, 'Ciao');
    const offered = offline.model.agentRequests.at(-1)?.tools?.map((tool) => tool.name);
    expect(offered).not.toContain('web_search');
    expect(offered).toContain('web_fetch');
    expect((await person.api.call(API.getCapabilities)).webSearch).toBe(false);
    await offline.close();
  });
});

describe('money', () => {
  const agentId = 'finance';

  it('is written down and summed for each currency', async () => {
    for (const args of [
      { kind: 'income', amount: 1_500, category: 'Stipendio', date: '2026-03-01' },
      { kind: 'expense', amount: 82.35, category: 'spesa', date: '2026-03-02' },
      { kind: 'expense', amount: 17.65, category: 'Spesa', date: '2026-03-05' },
      { kind: 'expense', amount: 40, category: 'viaggi', currency: 'USD', date: '2026-03-05' },
    ]) {
      expect((await server.use(user, 'finance_add', args, { agentId })).status).toBe('completed');
    }
    const period = { from: '2026-03-01', to: '2026-03-31' };
    const { output } = await server.use(user, 'finance_summary', period, { agentId });
    expect(JSON.parse(output)).toMatchObject([
      {
        currency: 'EUR',
        income: 1_500,
        expense: 100,
        balance: 1_400,
        byCategory: [
          { category: 'stipendio', total: 1_500 },
          { category: 'spesa', total: 100 },
        ],
      },
      { currency: 'USD', expense: 40 },
    ]);
    const listed = await server.use(user, 'finance_list', { category: 'spesa' }, { agentId });
    expect(listed.output).toContain('17.65 EUR');
    expect(listed.output).not.toContain('viaggi');
    const { items } = await user.api.call(API.getFinanceSummary, { query: period });
    expect(items[0]).toMatchObject({ currency: 'EUR', incomeCents: 150_000, expenseCents: 10_000 });
  });

  it.each([
    [
      { operation: 'loan', amount: 100_000, yearlyRate: 3, months: 240 },
      { monthlyPayment: 554.6, totalInterest: 33_103.42 },
    ],
    [{ operation: 'loan', amount: 1_200, yearlyRate: 0, months: 12 }, { monthlyPayment: 100 }],
    [
      { operation: 'savings', amount: 1_000, yearlyRate: 12, months: 12, monthly: 100 },
      { finalValue: 2_395.08, paid: 2_200, interest: 195.08 },
    ],
    [
      { operation: 'deposit', amount: 2_395.08, yearlyRate: 12, months: 12, initial: 1_000 },
      { monthlyDeposit: 100 },
    ],
  ])('is calculated exactly: %o', async (args, expected) => {
    const { output } = await server.use(user, 'finance_calculate', args, { agentId });
    expect(JSON.parse(output)).toMatchObject(expected);
  });

  it('is converted with the rates of the European Central Bank', async () => {
    const convert = (args: object) => server.use(user, 'exchange_rate', args);
    const dollars = await convert({ amount: 100, from: 'EUR', to: 'USD' });
    expect(JSON.parse(dollars.output)).toMatchObject({
      result: '110.00 USD',
      date: '2026-03-10',
    });
    const pounds = await convert({ amount: 110, from: 'USD', to: 'GBP' });
    expect(JSON.parse(pounds.output)).toMatchObject({ result: '88.00 GBP' });
    // One request is enough for an hour.
    expect(site.requests).toHaveLength(1);
    expect((await convert({ from: 'EUR', to: 'XYZ' })).output).toContain('XYZ');

    server.clock.advance(61 * 60_000);
    user = server.asUser(
      await server.client().call(API.refresh, { body: { refreshToken: user.tokens.refreshToken } }),
    );
    pages['/cambi.xml'] = { status: 503, body: '' };
    const down = await convert({ from: 'EUR', to: 'USD' });
    expect(down).toMatchObject({
      status: 'failed',
      output: expect.stringContaining('non sono raggiungibili'),
    });
  });
});

describe('code', () => {
  it('is run without access to anything', async () => {
    const run = async (code: string) =>
      JSON.parse((await server.use(user, 'run_javascript', { code })).output) as object;
    expect(await run('console.log("ok"); [3, 1, 2].sort()')).toMatchObject({
      ok: true,
      logs: ['ok'],
    });
    expect(await run('typeof process + typeof fetch + typeof require')).toMatchObject({
      result: expect.stringContaining('undefinedundefinedundefined'),
    });
    expect(await run('throw new Error("rotto")')).toMatchObject({
      ok: false,
      error: expect.stringContaining('rotto'),
    });
  });
});

describe('the analysis of a document', () => {
  const add = async (owner: TestUser, name: string, data: Buffer) => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(data)]), name);
    const { id } = await owner.api.upload(API.uploadDocument, form, { query: {} });
    await server.idle();
    return id;
  };
  const code = `const rows = rowsOf(documents[0]);
    ({ rows: rows.length, total: rows.reduce((sum, row) => sum + row.Importo, 0) })`;

  it('counts on the whole of it, also when it is longer than what can be read at once', async () => {
    const rows = 5_000;
    const line = '2026-03-01;Spesa al mercato, con molte parole;12,5\n';
    const csv = Buffer.from(`Data;Voce;Importo\n${line.repeat(rows)}`);
    const id = await add(user, 'spese.csv', csv);
    const { output } = await server.use(user, 'run_javascript', { code, documentIds: [id] });
    expect(output).toContain(`{"rows":${rows},"total":${rows * 12.5}}`);
    // What somebody else wrote may have ended up in the result.
    expect(output).toMatch(/^<untrusted_content [^>]*source="documento: spese.csv">/);
  });

  it('reads the sheets of Excel', async () => {
    const book = xlsx({
      Marzo: [
        ['Voce', 'Importo'],
        ['Affitto', 800],
        ['Luce', 62.4],
      ],
    });
    const id = await add(user, 'spese.xlsx', book);
    const { output } = await server.use(user, 'run_javascript', { code, documentIds: [id] });
    expect(output).toContain('{"rows":2,"total":862.4}');
  });

  it('does not reach the documents of others', async () => {
    const id = await add(await server.signUp(), 'segreti.csv', Buffer.from('Importo\n1'));
    const { output, status } = await server.use(user, 'run_javascript', {
      code,
      documentIds: [id],
    });
    expect(status).toBe('failed');
    expect(output).toContain('Documento non trovato');
  });
});

describe('the security agent', () => {
  const agentId = 'security';

  it('describes the account and closes the session the user approved', async () => {
    const second = server.asUser(
      await server.client().call(API.login, {
        body: {
          email: user.user.email,
          password: user.password,
          device: { name: 'Tablet perso', platform: 'android' },
        },
      }),
    );
    const { output } = await server.use(user, 'security_overview', {}, { agentId });
    const overview = JSON.parse(output) as { sessions: { id: string; device: string }[] };
    expect(overview).toMatchObject({
      autonomyMode: 'autonomous',
      webBrowsing: true,
      locked: false,
      secondFactor: { on: false },
      devicesSignInAgainAfterDays: 60,
    });
    const lost = overview.sessions.find((session) => session.device === 'Tablet perso');
    expect(overview.sessions).toHaveLength(2);

    const revoke = (device: string) =>
      server.use(
        user,
        'security_revoke_session',
        { id: lost?.id ?? '', device },
        { agentId, approve: true },
      );
    // The id of one device with the name of another: the user would be deceived.
    expect((await revoke('iPhone 17')).status).toBe('failed');
    await second.api.call(API.getMe);
    const done = await revoke('Tablet perso');
    expect(done.asked[0]?.summary).toContain('Tablet perso');
    expect(done.status).toBe('completed');
    await expect(second.api.call(API.getMe)).rejects.toMatchObject({ code: 'session_revoked' });
  });

  it('reads the log of what happened', async () => {
    const { output } = await server.use(user, 'security_activity', { area: 'auth' }, { agentId });
    expect(output).toContain('auth.register');
    expect(output).toContain('<untrusted_content');
  });

  it('examines a link without opening it', async () => {
    const url = at('/premio', 'poste-premi.example');
    const { output } = await server.use(user, 'security_check_url', { url }, { agentId });
    expect(output).toContain('sospetto');
    expect(site.requests).toEqual([]);
  });
});
