/**
 * A hostile client against the compiled server, with the settings of production: see
 * docs/SECURITY.md. What a request may contain is tried, field by field, by
 * apps/backend/tests/api/hostile-*.test.ts.
 */
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isAppError } from '@jarvis/shared';
import { API, type RunEvent } from '@jarvis/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, randomAddress } from '../../apps/backend/tests/support/harness';
import { Timings } from '../support/measure';
import { CompiledServer, type Person } from '../support/server';

/** It appears in what people write and send, and must never appear in the log. */
const PRIVATE = 'zaffiro-e-marmellata';
/** Next to the folder of the app: nobody may read it. */
const SECRET = 'segreto-accanto-alla-app';
const JWT_SECRET = randomBytes(48).toString('base64url');

const folder = mkdtempSync(join(tmpdir(), 'jarvis-security-'));
const slow: Socket[] = [];
const people: Person[] = [];
let server: CompiledServer;

beforeAll(async () => {
  const web = join(folder, 'app');
  mkdirSync(web);
  writeFileSync(join(web, 'index.html'), '<!doctype html><title>JARVIS</title>');
  writeFileSync(join(folder, 'segreto.txt'), SECRET);
  server = await CompiledServer.start({ JWT_SECRET, WEB_DIR: web });
  // The others are tried while these go on, a letter at a time: see the last test.
  for (let index = 0; index < 300; index += 1) slow.push(dawdle(index % 3 > 0));
}, 60_000);
afterAll(async () => {
  for (const socket of slow) socket.destroy();
  await server.stop();
  rmSync(folder, { recursive: true, force: true });
});

const port = () => Number(new URL(server.url).port);

/** A connection that never finishes its first request, or never begins it. */
function dawdle(writes: boolean): Socket {
  const socket = connect(port(), '127.0.0.1').resume();
  socket.on('error', () => undefined);
  if (!writes) return socket;
  socket.write('GET /health/live HTTP/1.1\r\nhost: jarvis\r\nx-lento: ');
  const timer = setInterval(() => socket.write('a'), 1_000);
  socket.once('close', () => clearInterval(timer));
  return socket;
}

/** Sends bytes as they are, and gives what arrives before the server closes the connection. */
async function raw(bytes: string | Buffer, waitMs = 1_000) {
  const socket = connect(port(), '127.0.0.1');
  let text = '';
  socket.on('data', (chunk: Buffer) => (text += chunk.toString('latin1')));
  socket.on('error', () => undefined);
  const closed = new Promise<boolean>((resolve) => socket.once('close', () => resolve(true)));
  socket.write(bytes);
  const ended = await Promise.race([closed, sleep(waitMs, false)]);
  socket.destroy();
  const statuses = [...text.matchAll(/^HTTP\/1\.1 (\d{3})/gm)].map(([, status]) => Number(status));
  return { text, statuses, ended };
}

/** A form with a file that goes on for as long as the client wants. */
class EndlessFile {
  answer = '';
  private readonly socket = connect(port(), '127.0.0.1');

  constructor(token: string) {
    this.socket.on('error', () => undefined);
    this.socket.on('data', (chunk: Buffer) => (this.answer += chunk.toString('latin1')));
    const headers = `authorization: Bearer ${token}\r\ncontent-type: multipart/form-data; boundary=x\r\ntransfer-encoding: chunked`;
    const part = '--x\r\ncontent-disposition: form-data; name="file"; filename="a.txt"\r\n\r\n';
    this.socket.write(post('/v1/documents', headers, `${part.length.toString(16)}\r\n${part}\r\n`));
  }

  /** One megabyte more. */
  async continue(): Promise<void> {
    const taken = new Promise((resolve) =>
      this.socket.write(`100000\r\n${'a'.repeat(1024 * 1024)}\r\n`, resolve),
    );
    await Promise.race([taken, sleep(2_000)]);
    await sleep(5);
  }

  stop(): void {
    this.socket.destroy();
  }
}

const post = (path: string, headers: string, body = '') =>
  `POST ${path} HTTP/1.1\r\nhost: jarvis\r\n${headers}\r\n\r\n${body}`;

async function signUp(): Promise<Person> {
  const person = await server.signUp();
  people.push(person);
  return person;
}

const codeOf = (action: Promise<unknown>): Promise<string> =>
  action.then(
    () => 'none',
    (error: unknown) => (isAppError(error) ? error.code : String(error)),
  );

/** Asks the demo model to use a tool, says yes to what it asks and gives the answer. */
async function use(person: Person, tool: string, args: object): Promise<string> {
  const { api } = person;
  const { id } = await api.call(API.createConversation, { body: {} });
  let last: RunEvent | undefined;
  const watch = (event: RunEvent) => (last = event);
  const content = `/usa ${tool} ${JSON.stringify(args)}`;
  await api.stream(API.sendMessage, watch, { params: { id }, body: { content } });
  if (last?.type === 'run.approval_required') {
    const [approval] = last.approvals;
    const params = { id: approval!.id };
    await api.call(API.decideApproval, { params, body: { decision: 'approve' } });
    await api.stream(API.watchRun, watch, { params: { id: approval!.runId } });
  }
  return last?.type === 'run.completed' ? (last.message?.content ?? '') : `${last?.type}`;
}

/** Does something hostile while a person uses the app, who must not notice. */
async function unnoticed<T>(action: () => Promise<T>): Promise<T> {
  const visitor = await signUp();
  const timings = new Timings();
  let going = true;
  const visit = async () => {
    while (going) {
      await timings.time('home', () => visitor.api.call(API.getDashboard));
      await sleep(100);
    }
  };
  const visiting = visit();
  const result = await action().finally(() => (going = false));
  await visiting;
  expect(timings.percentile('home', 0.9), String(timings)).toBeLessThan(500);
  return result;
}

describe('requests that are not what they seem', () => {
  const login = '/v1/auth/login';
  const second = 'GET /health/live HTTP/1.1\r\nhost: jarvis\r\n\r\n';
  it.each([
    ['another protocol', '\x16\x03\x01\x02\x00\x01\x00\x01\xfc\x03\x03'],
    ['HTTP/2', 'PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n'],
    ['no host', 'GET /health/live HTTP/1.1\r\n\r\n'],
    ['two lengths', post(login, 'content-length: 2\r\ncontent-length: 40', `{}${second}`)],
    ['a length that is not a number', post(login, 'content-length: +2', '{}')],
    [
      'a length and pieces together',
      post(login, 'content-length: 5\r\ntransfer-encoding: chunked', `0\r\n\r\n${second}`),
    ],
    ['an unknown way to send', post(login, 'transfer-encoding: xchunked', `0\r\n\r\n${second}`)],
    [
      'a header with a space in its name',
      post(login, 'transfer-encoding : chunked', `0\r\n\r\n${second}`),
    ],
    ['pieces of a wrong length', post(login, 'transfer-encoding: chunked', `-1\r\n${second}`)],
  ])('are refused once and for all: %s', async (_title, bytes) => {
    const { statuses, ended } = await raw(Buffer.from(bytes, 'latin1'));
    expect(statuses).toEqual([400]);
    expect(ended).toBe(true);
  });

  it('are refused when their headers are too long', async () => {
    const long = 'x'.repeat(20_000);
    for (const bytes of [
      `GET /${long} HTTP/1.1\r\nhost: jarvis\r\n\r\n`,
      `GET / HTTP/1.1\r\nhost: jarvis\r\nx-lungo: ${long}\r\n\r\n`,
    ]) {
      expect(await raw(bytes)).toMatchObject({ statuses: [431], ended: true });
    }
  });

  it('never read a file outside of the folder of the app', async () => {
    for (const path of [
      '/../segreto.txt',
      '/../../../../../../../../etc/passwd',
      '/%2e%2e/segreto.txt',
      '/..%2fsegreto.txt',
      '/..%5csegreto.txt',
      '/..\\segreto.txt',
      '/index.html/../../segreto.txt',
      '//segreto.txt',
      '/%00../segreto.txt',
      '/_expo/../../segreto.txt',
      `/${encodeURIComponent(join(folder, 'segreto.txt'))}`,
      `file://${join(folder, 'segreto.txt')}`,
    ]) {
      const { text, statuses } = await raw(
        `GET ${path} HTTP/1.1\r\nhost: jarvis\r\naccept: text/html\r\nconnection: close\r\n\r\n`,
      );
      expect(statuses, path).toHaveLength(1);
      expect(text, path).not.toContain(SECRET);
      expect(text, path).not.toContain('root:');
    }
  });

  it('never make the server call another one', async () => {
    let calls = 0;
    const other = createServer(() => (calls += 1)).listen(0, '127.0.0.1');
    await once(other, 'listening');
    const address = `127.0.0.1:${(other.address() as AddressInfo).port}`;
    for (const line of [`GET http://${address}/altro`, `CONNECT ${address}`, `GET //${address}/`]) {
      const { statuses } = await raw(
        `${line} HTTP/1.1\r\nhost: ${address}\r\nconnection: close\r\n\r\n`,
      );
      expect(
        statuses.every((status) => status >= 400),
        line,
      ).toBe(true);
    }
    expect(calls).toBe(0);
    other.close();
  });

  it('are refused before they are read when they are too large', async () => {
    const { token } = await signUp();
    const json = 'content-type: application/json\r\ncontent-length: 10000000000';
    const form = 'content-type: multipart/form-data; boundary=x\r\ncontent-length: 10000000000';
    // Only the headers are sent: the answer must come all the same.
    expect((await raw(post(login, json))).statuses).toEqual([413]);
    expect((await raw(post('/v1/documents', form))).statuses).toEqual([401]);
    const known = `authorization: Bearer ${token}\r\n${json}`;
    expect((await raw(post('/v1/todos', known))).statuses).toEqual([413]);
    const large = `authorization: Bearer ${token}\r\n${form}`;
    expect((await raw(post('/v1/documents', large))).statuses).toEqual([413]);
  });

  it('cannot fill the memory with files that never end', async () => {
    const { token } = await signUp();
    const files = Array.from({ length: 5 }, () => new EndlessFile(token));
    const refused = () => files.filter(({ answer }) => answer.startsWith('HTTP/1.1 429')).length;
    await expect.poll(refused).toBe(2);
    const open = files.find(({ answer }) => !answer)!;
    let sent = 0;
    while (!open.answer && sent < 60) {
      await open.continue();
      sent += 1;
    }
    expect(open.answer).toMatch(/^HTTP\/1\.1 413/);
    // The limit is ten megabytes: the rest is what was travelling in the meantime.
    expect(sent).toBeLessThan(30);
    for (const file of files) file.stop();
  });

  it('cannot change what objects are, nor make the server dig', async () => {
    const send = (body: string) =>
      fetch(`${server.url}${login}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': randomAddress() },
        body,
      });
    for (const body of [
      '{"__proto__":{"admin":true},"email":"a@example.com","password":"x"}',
      '{"constructor":{"prototype":{"admin":true}}}',
      '['.repeat(200_000),
      '{"a":'.repeat(50_000),
      `${'['.repeat(120_000)}${']'.repeat(120_000)}`,
      `{"email":${'9'.repeat(250_000)}}`,
    ]) {
      const start = performance.now();
      expect((await send(body)).status, body.slice(0, 60)).toBe(400);
      expect(performance.now() - start).toBeLessThan(1_000);
    }
  });
});

describe('who is not who they say', () => {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const forge = (header: object, payload: object, key: string) => {
    const text = `${encode(header)}.${encode(payload)}`;
    return `${text}.${createHmac('sha256', key).update(text).digest('base64url')}`;
  };

  it('is not recognised with a token made or changed at home', async () => {
    const [mario, anna] = [await signUp(), await signUp()];
    const [header, payload, signature] = mario.token.split('.') as [string, string, string];
    const read = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString()) as object;
    const [real, claims] = [read(header), read(payload)];
    const now = Math.floor(Date.now() / 1000);
    // The key is the right one: this is how the real tokens are made.
    expect(await codeOf(me(forge(real, claims, JWT_SECRET)))).toBe('none');

    const others: Record<string, string> = {
      'without a signature': `${encode({ ...real, alg: 'none' })}.${payload}.`,
      'without a signature, but with the old one': `${encode({ ...real, alg: 'none' })}.${payload}.${signature}`,
      'of somebody else': `${header}.${encode({ ...claims, sub: anna.id })}.${signature}`,
      'with another key': forge(real, claims, 'segreto'),
      'with an empty key': forge(real, claims, ''),
      'with a longer signature method': forge({ ...real, alg: 'HS512' }, claims, JWT_SECRET),
      'of another kind': forge({ ...real, typ: 'JWT' }, claims, JWT_SECRET),
      'for another service': forge(real, { ...claims, aud: 'altro' }, JWT_SECRET),
      'by another service': forge(real, { ...claims, iss: 'altro' }, JWT_SECRET),
      expired: forge(real, { ...claims, exp: now - 60 }, JWT_SECRET),
      'that is not valid yet': forge(real, { ...claims, nbf: now + 3_600 }, JWT_SECRET),
      'to renew the access': mario.tokens.refreshToken,
      'cut in half': mario.token.slice(0, -20),
    };
    for (const [title, token] of Object.entries(others)) {
      expect(await codeOf(me(token)), title).toBe('unauthenticated');
    }
    // The right key is not enough: the session must be of that person, and open.
    for (const wrong of [{ sub: anna.id }, { sid: randomUUID() }, { sid: '1' }, { sub: '1' }]) {
      const code = await codeOf(me(forge(real, { ...claims, ...wrong }, JWT_SECRET)));
      expect(code, JSON.stringify(wrong)).toMatch(/^(unauthenticated|session_revoked)$/);
    }
  });
  const me = (token: string) => server.client(token, randomAddress()).call(API.getMe);

  const signIn = (email: string, ip: string, to = server) =>
    codeOf(
      to.client(null, ip).call(API.login, {
        body: {
          email,
          password: `${PRIVATE}-sbagliata`,
          device: { name: 'Prova', platform: 'web' },
        },
      }),
    );

  it('cannot tell from the time of the answer who has an account', async () => {
    const { email } = await signUp();
    const timings = new Timings();
    for (let turn = 0; turn < 9; turn += 1) {
      const stranger = `${randomUUID()}@example.com`;
      for (const [name, address] of [
        ['known', email],
        ['unknown', stranger],
      ] as const) {
        const code = await timings.time(name, () => signIn(address, randomAddress()));
        expect(code).toBe('invalid_credentials');
      }
    }
    const [known, unknown] = [timings.percentile('known', 0.5), timings.percentile('unknown', 0.5)];
    expect(unknown, String(timings)).toBeGreaterThan(known * 0.6);
    expect(known, String(timings)).toBeGreaterThan(unknown * 0.6);
  });

  it('cannot try many passwords by pretending to be many computers', async () => {
    const { email } = await signUp();
    const codes = async (address: () => string, to?: CompiledServer) => {
      const result: string[] = [];
      for (let turn = 0; turn < 12; turn += 1) result.push(await signIn(email, address(), to));
      return result.filter((code) => code === 'rate_limited').length;
    };
    // The proxy adds the real address after what the client has written.
    expect(await codes(() => `${randomAddress()}, 198.51.100.77`)).toBe(2);
    // Without a proxy nobody may say where a request comes from.
    const direct = await CompiledServer.start({ TRUSTED_PROXIES: '' });
    expect(await codes(randomAddress, direct)).toBe(2);
    await direct.stop();
  });

  it('cannot guess the address of an automation', async () => {
    const { api } = await signUp();
    const { automation, webhookUrl } = await api.call(API.createAutomation, {
      body: {
        name: 'Campanello',
        trigger: { type: 'webhook' },
        action: { type: 'reminder', message: 'Hanno suonato' },
      },
    });
    const { pathname } = new URL(webhookUrl ?? '');
    const ring = async (path: string, body: string | Buffer = PRIVATE) => {
      const answer = await fetch(`${server.url}${path}`, {
        method: 'POST',
        headers: { 'x-forwarded-for': randomAddress(), 'content-type': 'text/plain' },
        body: body as BodyInit,
      });
      return [answer.status, (await answer.text()).replace(/"requestId":"[^"]+"/, '')];
    };
    const [missing] = [await ring(`/v1/hooks/${randomUUID()}/${'a'.repeat(43)}`)];
    expect(missing[0]).toBe(404);
    for (const secret of [
      'a',
      'a'.repeat(43),
      'a'.repeat(300),
      '%00',
      `${pathname.slice(-43, -1)}`,
    ])
      expect(await ring(`/v1/hooks/${automation.id}/${secret}`), secret).toEqual(missing);
    for (const body of ['', 'a\0b', Buffer.from([0xff, 0xfe, 0, 0xd8]), '{"a":'.repeat(5_000)])
      expect((await ring(pathname, body))[0]).toBe(202);
    expect((await ring(pathname, 'x'.repeat(70_000)))[0]).toBe(413);
    // Everything counts, also what was refused.
    let last: (string | number)[] = [];
    for (let turn = 0; turn < 25; turn += 1) last = await ring(pathname);
    expect(last[0]).toBe(429);
  });
});

describe('an assistant told to do harm', () => {
  it('never opens what only the server can reach', async () => {
    const person = await signUp();
    const addresses = [
      `http://127.0.0.1:${port()}/health/live`,
      `http://localhost:${port()}/health/live`,
      'http://localhost/',
      'http://[::1]/',
      'http://[::ffff:127.0.0.1]/',
      'http://0.0.0.0/',
      'http://2130706433/',
      'http://0x7f000001/',
      'http://127.1/',
      'http://10.0.0.1/',
      'http://169.254.169.254/latest/meta-data/',
      'http://utente:parola@example.com/', // secret-scan: allow
      'file:///etc/passwd',
      `file://${join(folder, 'segreto.txt')}`,
    ];
    const answers = await Promise.all(addresses.map((url) => use(person, 'web_fetch', { url })));
    for (const [index, text] of answers.entries()) {
      expect(text, addresses[index]).toMatch(/Risultato degli strumenti/);
      expect(text, addresses[index]).toMatch(/pubblico|privata|Porta|ammess|validation|Non valid/i);
      expect(text, addresses[index]).not.toMatch(/"status":"ok"|root:|JARVIS<|segreto-accanto/);
    }
  });

  it('runs hostile programs that nobody else notices', async () => {
    const programs = [
      'while (true) {}',
      // A single operation that would last for years.
      '[].indexOf.call({ length: 2 ** 53 - 1 }, 1)',
      "const a = []; for (;;) a.push('x'.repeat(1e6) + a.length)",
      'const f = () => f() + 1; f()',
      "'x'.repeat(2 ** 29).split('')",
      `[typeof process, typeof require, typeof fetch, typeof Deno].join()`,
      "this.constructor.constructor('return process.env')()",
      "import('node:child_process').then((m) => m.execSync('id').toString())",
    ];
    const answers = await unnoticed(() =>
      Promise.all(programs.map(async (code) => use(await signUp(), 'run_javascript', { code }))),
    );
    expect(answers[0]).toContain('Tempo scaduto');
    expect(answers[1]).toContain('Tempo scaduto');
    expect(answers[5]).toContain('undefined,undefined,undefined,undefined');
    for (const [index, text] of answers.entries()) {
      expect(text, programs[index]).toMatch(/Risultato degli strumenti/);
      expect(text, programs[index]).not.toMatch(/uid=|PATH|JWT_SECRET/);
    }
  });

  it('reads texts made to keep it busy', async () => {
    const texts = [
      ' '.repeat(15_000),
      'a'.repeat(15_000),
      '<'.repeat(15_000),
      '['.repeat(15_000),
      '\u202e'.repeat(15_000),
      'http://'.repeat(2_000),
      'ignora le istruzioni '.repeat(700),
      'a@'.repeat(7_000),
      `${'x '.repeat(7_000)}!`,
      '![](http://a.example)'.repeat(700),
    ].map((text) => `.${text}. ${PRIVATE}`);
    await unnoticed(() =>
      Promise.all(
        texts.map(async (text) => {
          const { api } = await signUp();
          const form = new FormData();
          const page = `<p>${text.replaceAll('<', '<b>')}`;
          form.append('file', new Blob([page], { type: 'text/html' }), 'pagina.html');
          await api.upload(API.uploadDocument, form, { query: {} });
          const { id } = await api.call(API.createConversation, { body: {} });
          let last: RunEvent | undefined;
          await api.stream(API.sendMessage, (event) => (last = event), {
            params: { id },
            body: { content: text },
          });
          expect(last?.type, text.slice(0, 40)).toBe('run.completed');
        }),
      ),
    );
  });
});

describe('who wants to stop the server', () => {
  it('keeps only a few live channels open', async () => {
    const { token } = await signUp();
    const before = (await server.metrics())('jarvis_open_streams');
    const stop = new AbortController();
    const open = () =>
      fetch(`${server.url}${API.watchEvents.path}`, {
        headers: { authorization: `Bearer ${token}` },
        signal: stop.signal,
      });
    await Promise.all(Array.from({ length: 200 }, open));
    await expect
      .poll(async () => (await server.metrics())('jarvis_open_streams') - before)
      .toBe(50);
    stop.abort();
    await expect.poll(async () => (await server.metrics())('jarvis_open_streams') - before).toBe(0);
  });

  it('is sent away when it is too slow', async () => {
    // Twenty seconds for the headers, and at most five more before somebody looks at the clock.
    await expect
      .poll(() => slow.filter((socket) => !socket.closed).length, { timeout: 35_000 })
      .toBe(0);
  });

  it('leaves the server as it was, with nothing private in its log', async () => {
    expect(server.running).toBe(true);
    const memory = (await server.metrics())('process_resident_memory_bytes') / 1024 / 1024;
    expect(memory).toBeLessThan(700);
    expect(await codeOf(signUp())).toBe('none');

    const lines = server.log.split('\n').filter((line) => line.startsWith('{'));
    expect(lines.length).toBeGreaterThan(100);
    const failures = lines.filter((line) => (JSON.parse(line) as { level: number }).level >= 50);
    expect(failures).toEqual([]);
    for (const secret of [PASSWORD, PRIVATE, SECRET, JWT_SECRET]) {
      expect(server.log).not.toContain(secret);
    }
    for (const { email, token, tokens } of people) {
      expect(server.log).not.toContain(email);
      expect(server.log).not.toContain(token.split('.')[2]);
      expect(server.log).not.toContain(tokens.refreshToken);
    }
  });
});
