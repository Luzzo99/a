import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parseEnv } from 'node:util';
import { ConfigError, ENV_NAMES, loadConfig } from '../../src/core/config';

const KEY = Buffer.alloc(32, 1).toString('base64');
const PRODUCTION = {
  NODE_ENV: 'production',
  PUBLIC_URL: 'https://jarvis.example.com/',
  DATABASE_URL: 'postgres://db/jarvis',
  JWT_SECRET: 'x'.repeat(32),
  ENCRYPTION_KEYS: `k2:${KEY},k1:${Buffer.alloc(32, 2).toString('base64')}`,
  OPENAI_API_KEY: 'sk-prova',
};

describe('loadConfig', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jarvis-config-'));
  afterAll(() => rmSync(dir, { recursive: true }));

  it('reads a complete production configuration', () => {
    const config = loadConfig({
      ...PRODUCTION,
      TRUSTED_PROXIES: '10.0.0.2, uniquelocal',
      CORS_ORIGINS: 'https://app.example.com',
      REDIS_URL: '',
    });
    expect(config).toMatchObject({
      publicUrl: 'https://jarvis.example.com',
      trustedProxies: ['10.0.0.2', 'uniquelocal'],
      corsOrigins: ['https://app.example.com'],
      redisUrl: null,
      ai: { provider: 'openai', apiKey: 'sk-prova' },
    });
    expect(config.encryptionKeys.map(({ id }) => id)).toEqual(['k2', 'k1']);
  });

  it('is described completely by the example file, which works as it is', () => {
    const example = parseEnv(readFileSync(new URL('../../.env.example', import.meta.url), 'utf8'));
    expect(Object.keys(example).sort()).toEqual([...ENV_NAMES].sort());
    const [described, defaults] = [{ ...example, DATA_DIR: dir }, { DATA_DIR: dir }].map((env) =>
      loadConfig(env),
    );
    expect(described).toEqual(defaults);
  });

  it('accepts what a hosting service can fill in by itself', () => {
    const { PUBLIC_URL: _address, ...hosted } = PRODUCTION;
    const config = loadConfig({
      ...hosted,
      RENDER_EXTERNAL_URL: 'https://jarvis-prova.onrender.com',
      ENCRYPTION_KEYS: KEY,
      OPENAI_API_KEY: 'demo',
      MAX_ACCOUNTS: '1',
    });
    expect(config).toMatchObject({
      publicUrl: 'https://jarvis-prova.onrender.com',
      ai: { provider: 'demo' },
      maxAccounts: 1,
      encryptionKeys: [{ id: '0', key: Buffer.alloc(32, 1) }],
    });
    expect(loadConfig(PRODUCTION).maxAccounts).toBeNull();
  });

  it.each([
    ['DATABASE_URL', undefined, /DATABASE_URL/],
    ['JWT_SECRET', undefined, /JWT_SECRET/],
    ['JWT_SECRET', 'corto', /32 caratteri/],
    ['ENCRYPTION_KEYS', undefined, /ENCRYPTION_KEYS/],
    ['ENCRYPTION_KEYS', 'k1:troppocorta', /32 byte/],
    ['PUBLIC_URL', 'http://jarvis.example.com', /https/],
    ['OPENAI_API_KEY', undefined, /demo/],
    ['ENCRYPTION_KEYS', 'soltantoparole', /32 byte/],
    ['MAX_ACCOUNTS', '0', /MAX_ACCOUNTS/],
    ['PORT', 'tremila', /PORT/],
    ['ROLE', 'worker', /REDIS_URL/],
    ['WEB_DIR', '/cartella/che/non/esiste', /WEB_DIR/],
    ['APNS_KEY_ID', 'ABC', /APNs incompleta/],
    ['GOOGLE_CLIENT_ID', 'id', /GOOGLE_CLIENT_SECRET/],
    ['PRIVACY_URL', 'javascript:alert(1)', /PRIVACY_URL/],
    ['SUPPORT_EMAIL', 'nessuno', /SUPPORT_EMAIL/],
  ])('refuses to start in production when %s is %s', (name, value, message) => {
    expect(() => loadConfig({ ...PRODUCTION, [name]: value })).toThrow(ConfigError);
    expect(() => loadConfig({ ...PRODUCTION, [name]: value })).toThrow(message);
  });

  it('can answer with the plan of its only person, through Claude Code', () => {
    const { OPENAI_API_KEY: _key, ...others } = PRODUCTION;
    const env = { ...others, AI_PROVIDER: 'claude', DATA_DIR: dir };
    expect(() => loadConfig(env)).toThrow(/MAX_ACCOUNTS=1/);
    expect(() => loadConfig({ ...env, MAX_ACCOUNTS: '2' })).toThrow(/MAX_ACCOUNTS=1/);
    expect(loadConfig({ ...env, MAX_ACCOUNTS: '1' }).ai).toEqual({
      provider: 'claude',
      command: ['claude'],
      folder: join(dir, 'claude-work'),
      models: { chosen: null, quick: 'haiku', default: 'sonnet' },
    });
    const script = { CLAUDE_COMMAND: 'C:\\JARVIS\\cli.js', CLAUDE_MODEL: 'opus' };
    expect(loadConfig({ ...env, MAX_ACCOUNTS: '1', ...script }).ai).toMatchObject({
      command: [process.execPath, 'C:\\JARVIS\\cli.js'],
      models: { chosen: 'opus' },
    });
  });

  it('needs no other program for the server of one person', () => {
    const { DATABASE_URL: _database, ...others } = PRODUCTION;
    const personal = { ...others, MAX_ACCOUNTS: '1', DATA_DIR: dir, LOG_FILE: 'jarvis.log' };
    expect(() => loadConfig({ ...personal, MAX_ACCOUNTS: '2' })).toThrow(/DATABASE_URL/);
    expect(loadConfig(personal)).toMatchObject({
      dataDir: dir,
      database: { kind: 'pglite', dir: join(dir, 'pglite'), copies: join(dir, 'backups') },
      logFile: resolve('jarvis.log'),
    });
    expect(loadConfig({ ...personal, BACKUP_DIR: '/altro/disco' }).database).toMatchObject({
      copies: resolve('/altro/disco'),
    });
    // Inside the computer nobody can listen; outside anybody could.
    for (const address of ['http://localhost:3000', 'http://127.0.0.1:3000']) {
      expect(loadConfig({ ...personal, PUBLIC_URL: address }).publicUrl).toBe(address);
      expect(() => loadConfig({ ...PRODUCTION, PUBLIC_URL: address })).toThrow(/https/);
    }
    for (const address of ['http://192.168.1.20:3000', 'http://localhost.example.com']) {
      expect(() => loadConfig({ ...personal, PUBLIC_URL: address })).toThrow(/https/);
    }
  });

  it('gives more room to who answers with a plan that is already paid', () => {
    const claude = { AI_PROVIDER: 'claude', MAX_ACCOUNTS: '1', DATA_DIR: dir };
    expect(loadConfig({ DATA_DIR: dir }).limits.free.tokens).toBe(300_000);
    expect(loadConfig(claude).limits.free.tokens).toBe(10_000_000);
    expect(loadConfig({ ...claude, FREE_DAILY_TOKENS: '500' }).limits.free.tokens).toBe(500);
    expect(() => loadConfig({ ...claude, FREE_DAILY_TOKENS: 'tanti' })).toThrow(
      /FREE_DAILY_TOKENS/,
    );
  });

  it('never quotes a private key in an error', () => {
    const run = () =>
      loadConfig({ ...PRODUCTION, FCM_SERVICE_ACCOUNT: '{"private_key":"segretissima"' });
    expect(run).toThrow(/FCM_SERVICE_ACCOUNT/);
    expect(run).not.toThrow(/segretissima/);
  });

  it('reads the service account also in base64', () => {
    const account = JSON.stringify({
      project_id: 'progetto',
      client_email: 'a@b.c',
      private_key: 'chiave',
    });
    for (const value of [account, Buffer.from(account).toString('base64')]) {
      expect(loadConfig({ ...PRODUCTION, FCM_SERVICE_ACCOUNT: value }).fcm).toEqual({
        projectId: 'progetto',
        clientEmail: 'a@b.c',
        privateKey: 'chiave',
      });
    }
  });

  it('creates development keys once and keeps them private', () => {
    const first = loadConfig({ DATA_DIR: dir });
    const second = loadConfig({ DATA_DIR: dir });
    expect(second.jwtSecret).toEqual(first.jwtSecret);
    expect(second.encryptionKeys).toEqual(first.encryptionKeys);
    expect(first.ai.provider).toBe('demo');
    const file = join(dir, 'dev-secrets.json');
    expect(readFileSync(file, 'utf8')).toContain('jwtSecret');
    // Windows keeps the files of a person private by itself, in another way.
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o077).toBe(0);
  });
});
