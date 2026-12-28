import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import { sleep } from '@jarvis/shared';
import { API } from '@jarvis/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanUp } from '../../src/orchestrator/housekeeping';
import { eventually } from '../support/errors';
import { png } from '../support/files';
import { Harness, randomAddress, type TestUser } from '../support/harness';

let server: Harness;
beforeAll(async () => {
  server = await Harness.start({
    env: { METRICS_TOKEN: 'gettone-delle-metriche', CORS_ORIGINS: 'https://app.jarvis.test' },
  });
});
afterAll(() => server.close());

const get = (path: string, headers: Record<string, string> = {}) =>
  fetch(`${server.url}${path}`, { headers });

describe('monitoring', () => {
  it('says that the server is alive and ready', async () => {
    expect(await (await get('/health/live')).json()).toEqual({ status: 'ok' });
    const ready = await get('/health/ready');
    expect(ready.status).toBe(200);
    expect(await ready.json()).toMatchObject({ checks: { database: 'ok', cache: 'ok' } });
  });

  it('says that it is not ready when the database is gone', async () => {
    const other = await Harness.start({ workers: false });
    await other.db.close();
    const answer = await fetch(`${other.url}/health/ready`);
    expect(answer.status).toBe(503);
    expect(await answer.json()).toMatchObject({ status: 'failed', checks: { database: 'failed' } });
    expect(other.takeErrors()).toHaveLength(1);
    expect((await fetch(`${other.url}/health/live`)).status).toBe(200);
  });

  it('gives the metrics only to who has the token, without addresses of single items', async () => {
    const user = await server.signUp();
    const { conversationId } = await server.say(user, 'Ciao');
    await server.idle();
    expect((await get('/metrics')).status).toBe(404);
    expect((await get('/metrics', { authorization: 'Bearer sbagliato' })).status).toBe(404);
    const read = async () =>
      (await get('/metrics', { authorization: 'Bearer gettone-delle-metriche' })).text();
    const text = await read();
    expect(text).toContain('jarvis_agent_runs_total{kind="chat",agent="personal"');
    expect(text).toContain('route="/v1/conversations"');
    expect(text).toContain('jarvis_jobs_waiting{queue="interactive"} 0');
    expect(text).not.toContain(conversationId);

    // As infrastructure/database/backup.sh does after a good copy.
    expect(text).toContain('jarvis_last_backup_timestamp_seconds 0');
    await server.container.db.query('insert into backups (bytes) values (1200)');
    const last = /jarvis_last_backup_timestamp_seconds (\d+)/.exec(await read())?.[1];
    expect(Date.now() / 1000 - Number(last)).toBeLessThan(60);
  });
});

describe('web security', () => {
  it('protects every answer', async () => {
    const answer = await get('/health/live');
    expect(answer.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(answer.headers.get('x-content-type-options')).toBe('nosniff');
    expect(answer.headers.get('strict-transport-security')).toBeTruthy();
    expect(answer.headers.get('cache-control')).toBe('no-store');
    expect(answer.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
    expect(answer.headers.get('x-powered-by')).toBeNull();
  });

  it('opens to the pages of the app and to no others', async () => {
    const ask = (origin: string) =>
      fetch(`${server.url}/v1/me`, {
        method: 'OPTIONS',
        headers: {
          origin,
          'access-control-request-method': 'PATCH',
          'access-control-request-headers': 'authorization',
        },
      }).then((answer) => answer.headers.get('access-control-allow-origin'));
    expect(await ask('https://app.jarvis.test')).toBe('https://app.jarvis.test');
    expect(await ask('https://ladro.example')).toBeNull();
    expect(await ask('http://localhost:8081')).toBeNull();
  });

  it('answers every mistake in the same format and never shows its insides', async () => {
    const missing = await get('/v1/non-esiste');
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({
      error: {
        code: 'not_found',
        message: 'Risorsa non trovata',
        requestId: missing.headers.get('x-request-id'),
      },
    });
    const post = (body: string, type = 'application/json') =>
      fetch(`${server.url}/v1/auth/login`, {
        method: 'POST',
        headers: { 'content-type': type },
        body,
      });
    for (const [answer, status] of [
      [await post('{rotto'), 400],
      [await post('a=b', 'application/x-www-form-urlencoded'), 415],
      [await post(JSON.stringify({ email: 'x'.repeat(300_000) })), 413],
      [await get('/v1/conversations/%'), 400],
    ] as const) {
      expect(answer.status).toBe(status);
      const text = await answer.text();
      expect(JSON.parse(text)).toHaveProperty('error.code');
      expect(text).not.toMatch(/at \w+|node_modules|\.ts/);
    }
  });

  it('closes the oldest live channels of who opens too many', async () => {
    const [user, other] = [await server.signUp(), await server.signUp()];
    const stop = new AbortController();
    const ended: string[] = [];
    const open = async ({ headers }: TestUser, name: string) => {
      const answer = await fetch(`${server.url}${API.watchEvents.path}`, {
        headers,
        signal: stop.signal,
      });
      answer.text().then(
        () => ended.push(name),
        () => undefined,
      );
    };
    await open(other, 'other');
    for (let index = 1; index <= 52; index += 1) await open(user, `${index}`);
    await eventually(() => expect(ended).toEqual(['1', '2']));
    stop.abort();
  });

  it('slows down who asks too much', async () => {
    const busy = await Harness.start({ env: { RATE_LIMIT_PER_MINUTE: '5' } });
    const headers = { 'x-forwarded-for': randomAddress() };
    const answers: Response[] = [];
    for (let index = 0; index < 7; index += 1) {
      answers.push(await fetch(`${busy.url}/v1/capabilities`, { headers }));
    }
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200, 200, 200, 429, 429]);
    expect(Number(answers[5]?.headers.get('retry-after'))).toBeGreaterThan(0);
    await busy.close();
  });
});

describe('the page to choose a new password', () => {
  it('allows only its own script and is never kept by a proxy', async () => {
    const [first, second] = [await get('/reset-password'), await get('/reset-password')];
    const policy = first.headers.get('content-security-policy') ?? '';
    const nonce = /script-src 'nonce-([\w-]+)'/.exec(policy)?.[1] ?? '';
    expect(await first.text()).toContain(`<script nonce="${nonce}">`);
    expect(policy).toContain("frame-ancestors 'none'");
    expect(first.headers.get('cache-control')).toBe('no-store');
    expect(second.headers.get('content-security-policy')).not.toContain(nonce);
  });
});

describe('the web version of the app', () => {
  const folder = mkdtempSync(join(tmpdir(), 'jarvis-web-'));
  let web: Harness;
  beforeAll(async () => {
    mkdirSync(join(folder, '_expo/static/js'), { recursive: true });
    writeFileSync(join(folder, 'index.html'), '<title>JARVIS</title>');
    writeFileSync(join(folder, '_expo/static/js/app-1a2b.js'), 'app()');
    writeFileSync(join(folder, '_expo/static/js/app-1a2b.js.br'), brotliCompressSync('app()'));
    writeFileSync(join(folder, 'sw.js'), 'worker()');
    writeFileSync(join(folder, 'sw.js.br'), brotliCompressSync('worker()'));
    writeFileSync(join(folder, '.env'), 'SEGRETO=1');
    web = await Harness.start({ env: { WEB_DIR: folder }, workers: false });
  });
  afterAll(async () => {
    await web.close();
    rmSync(folder, { recursive: true });
  });
  const open = (path: string, accept = 'text/html,*/*;q=0.8') =>
    fetch(`${web.url}${path}`, { headers: { accept, 'accept-encoding': 'gzip, br' } });

  it('answers the address of any screen with the page of the app', async () => {
    for (const path of ['/', '/login', '/chat/0190', '/settings/integrations/google?state=x']) {
      const answer = await open(path);
      expect(answer.status).toBe(200);
      expect(answer.headers.get('content-type')).toContain('text/html');
      expect(await answer.text()).toContain('JARVIS');
      const policy = answer.headers.get('content-security-policy') ?? '';
      expect(policy).toContain("script-src 'self';");
      expect(policy).toContain("connect-src 'self' blob:;");
      expect(answer.headers.get('cache-control')).toBe('public, no-cache');
    }
  });

  it('keeps answering the app, and says what is missing instead of opening a screen', async () => {
    expect(await (await open('/v1/capabilities', '*/*')).json()).toHaveProperty('ai', 'demo');
    for (const [path, accept] of [
      ['/v1/non-esiste', 'text/html'],
      ['/_expo/static/js/vecchia.js', '*/*'],
      ['/login', 'application/json'],
      ['/.env', '*/*'],
      ['/..%2f..%2fetc%2fpasswd', '*/*'],
    ] as const) {
      const answer = await open(path, accept);
      expect([400, 404]).toContain(answer.status);
      expect(await answer.text()).not.toContain('SEGRETO');
    }
  });

  it('lets the browser keep the files that never change, already compressed', async () => {
    const answer = await open('/_expo/static/js/app-1a2b.js', '*/*');
    expect(await answer.text()).toBe('app()');
    expect(answer.headers.get('content-encoding')).toBe('br');
    expect(answer.headers.get('content-type')).toContain('javascript');
    expect(answer.headers.get('cache-control')).toContain('immutable');
  });

  it('lets the worker of the notifications show a picture, and always gives the last one', async () => {
    const answer = await open('/sw.js', '*/*');
    expect(await answer.text()).toBe('worker()');
    expect(answer.headers.get('content-security-policy')).toContain("img-src 'self'");
    expect(answer.headers.get('cache-control')).toBe('public, no-cache');
  });

  it('keeps the link between the two windows only while Google answers', async () => {
    const opener = async (path: string) =>
      (await open(path)).headers.get('cross-origin-opener-policy');
    expect(await opener('/')).toBe('same-origin-allow-popups');
    expect(await opener('/oauth/google?state=x&code=y')).toBe('unsafe-none');
  });
});

describe('the end of the server', () => {
  it('waits for the answers in progress, not for the connections nobody uses', async () => {
    const other = await Harness.start();
    const port = Number(new URL(other.url).port);
    const unused = connect(port, '127.0.0.1');
    const slow = connect(port, '127.0.0.1');
    await Promise.all([once(unused, 'connect'), once(slow, 'connect')]);
    let answer = '';
    slow.setEncoding('utf8').on('data', (chunk: string) => (answer += chunk));
    const body = JSON.stringify({ refreshToken: 'x'.repeat(43) });
    const head = `POST /v1/auth/refresh HTTP/1.1\r\nhost: jarvis\r\ncontent-type: application/json\r\ncontent-length: ${body.length}\r\n\r\n`;
    slow.write(head + body.slice(0, 10));
    await sleep(50);

    const closed = other.close();
    await sleep(50);
    slow.write(body.slice(10));
    await Promise.all([closed, once(slow, 'close')]);
    expect(answer).toMatch(/^HTTP\/1\.1 401 /);
    expect(answer).toContain('unauthenticated');
    expect(unused.destroyed).toBe(true);
    // Later than this the unused connection would have been closed all the same.
  }, 15_000);
});

describe('housekeeping', () => {
  it('deletes what is old and keeps what is still needed', async () => {
    const user = await server.signUp();
    const { id } = user.user;
    const { db, audit } = server.container;
    for (const [age, name] of [
      ['100 days', 'vecchia'],
      ['1 day', 'recente'],
    ]) {
      await db.query(
        `insert into notifications (user_id, kind, title, body, created_at)
         values ($1, 'goal', $2, '', now() - $3::interval)`,
        [id, name, age],
      );
      await db.query(
        `insert into usage_daily (user_id, day, tokens) values ($1, current_date - $2::interval, 1)`,
        [id, age],
      );
    }
    await db.query(
      `insert into reports (user_id, kind, target_id, reason, note, content, created_at) values
         ($1, 'message', $1, 'wrong', '', 'vecchia', now() - interval '400 days'),
         ($1, 'message', $1, 'wrong', '', 'recente', now() - interval '300 days')`,
      [id],
    );
    await db.query(
      `insert into audit_log (user_id, actor, action, outcome, created_at) values
         ($1, 'user', 'auth.vecchia', 'success', now() - interval '400 days'),
         ($1, 'user', 'auth.recente', 'success', now() - interval '300 days')`,
      [id],
    );
    await db.query(
      `insert into sessions (user_id, device_name, platform, created_at, last_seen_at, revoked_at)
       values ($1, 'Vecchio telefono', 'ios', now() - interval '90 days', now() - interval '60 days',
         now() - interval '40 days')`,
      [id],
    );
    // Whoever put a suggestion aside for the longest time has been left in peace all of it.
    await db.query(
      `insert into suggestion_dismissals (user_id, key, created_at) values
         ($1, 'vecchio', now() - interval '91 days'), ($1, 'recente', now() - interval '89 days')`,
      [id],
    );
    // Photos chosen for a message that was never sent.
    const [old, chosen] = [
      await server.container.images.upload(id, { name: 'vecchia.png', data: png() }),
      await server.container.images.upload(id, { name: 'recente.png', data: png() }),
    ];
    await db.query(`update images set created_at = now() - interval '25 hours' where id = $1`, [
      old.id,
    ]);
    await cleanUp(db, audit);

    const { items } = await user.api.call(API.listNotifications, { query: {} });
    expect(items.map((item) => item.title)).toEqual(['recente']);
    const log = await user.api.call(API.listAudit, { query: { area: 'auth' } });
    expect(log.items.map((item) => item.action).sort()).toEqual(['auth.recente', 'auth.register']);
    const count = async (table: string) =>
      (await db.query(`select 1 from ${table} where user_id = $1`, [id])).rowCount;
    expect(await count('usage_daily')).toBe(1);
    expect(await count('reports')).toBe(1);
    expect(await count('sessions')).toBe(1);
    const aside = await db.query('select key from suggestion_dismissals where user_id = $1', [id]);
    expect(aside.rows).toEqual([{ key: 'recente' }]);
    expect((await db.query('select id from images where user_id = $1', [id])).rows).toEqual([
      { id: chosen.id },
    ]);
    // The user is still signed in.
    await user.api.call(API.getMe);
  });

  it('does not let anybody rewrite the log', async () => {
    const user = await server.signUp();
    const rewrite = server.db.query(`update audit_log set action = 'altro' where user_id = $1`, [
      user.user.id,
    ]);
    await expect(rewrite).rejects.toThrow();
  });
});
