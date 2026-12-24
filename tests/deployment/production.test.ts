/**
 * Starts the real production services of infrastructure/deployment on this computer, next to
 * anything else that is running, and removes them at the end. It needs Docker and the image:
 *   docker build -f infrastructure/docker/Dockerfile -t jarvis:latest .
 */
import { execFile } from 'node:child_process';
import {
  copyFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import { parseEnv, promisify } from 'node:util';
import { ApiClient, type HttpFetch } from '@jarvis/shared';
import { API, type RunEvent } from '@jarvis/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const run = promisify(execFile);
const SOURCE = fileURLToPath(new URL('../../infrastructure/deployment', import.meta.url));
const DASHBOARD = new URL(
  '../../infrastructure/monitoring/grafana/dashboards/jarvis.json',
  import.meta.url,
);
const [HTTP, HTTPS, GRAFANA] = [18080, 18443, 13001];
const SITE = `https://localhost:${HTTPS}`;
const EMAIL = 'giulia@example.com';

const folder = mkdtempSync(join(tmpdir(), 'jarvis-production-'));
const envFile = join(folder, '.env');
let token: string | null = null;
let secrets: NodeJS.Dict<string> = {};

const compose = async (...args: string[]): Promise<string> => {
  const project = ['-p', 'jarvis-check', '-f', join(SOURCE, 'compose.yaml'), '--env-file', envFile];
  const { stdout } = await run('docker', ['compose', ...project, ...args], {
    env: { ...process.env, ENV_FILE: envFile },
    maxBuffer: 1e8,
  });
  return stdout;
};
const start = (...args: string[]) => compose('up', '--detach', '--wait', ...args);
const inside = (service: string, ...command: string[]) =>
  compose('exec', '--no-TTY', service, ...command);

const api = new ApiClient({
  baseUrl: () => SITE,
  fetch: fetch as unknown as HttpFetch,
  accessToken: async () => token,
});
const titles = async () =>
  (await api.call(API.listTodos, { query: { status: 'open' } })).items.map(({ title }) => title);

beforeAll(async () => {
  copyFileSync(join(SOURCE, 'prepare.sh'), join(folder, 'prepare.sh'));
  copyFileSync(join(SOURCE, '.env.example'), join(folder, '.env.example'));
  await run('sh', [join(folder, 'prepare.sh'), 'localhost']);
  const settings = {
    OPENAI_API_KEY: 'demo',
    MAX_ACCOUNTS: '1',
    BACKUP_DIR: join(folder, 'backups'),
    HTTP_PORT: HTTP,
    HTTPS_PORT: HTTPS,
    GRAFANA_PORT: GRAFANA,
    VERSION: process.env.VERSION ?? 'latest',
  };
  const written = readFileSync(envFile, 'utf8');
  // The last value of a name wins.
  writeFileSync(
    envFile,
    `${written}\n${Object.entries(settings)
      .map(([name, value]) => `${name}=${value}\n`)
      .join('')}`,
  );
  secrets = parseEnv(readFileSync(envFile, 'utf8'));

  await start();
  // For "localhost" Caddy signs the certificate by itself.
  const authority = await inside('caddy', 'cat', '/data/caddy/pki/authorities/local/root.crt');
  tls.setDefaultCACertificates([...tls.getCACertificates('default'), authority]);
  const { tokens } = await api.call(API.register, {
    body: {
      email: EMAIL,
      displayName: 'Giulia',
      password: 'cavallo-batteria-42',
      device: { name: 'Prova', platform: 'web' },
    },
  });
  token = tokens.accessToken;
}, 300_000);

afterAll(async () => {
  await compose('--profile', 'monitoring', 'down', '--volumes', '--timeout', '5');
  rmSync(folder, { recursive: true, force: true });
}, 120_000);

describe('the production services', () => {
  it('refuse to write new secrets over the ones in use', async () => {
    await expect(run('sh', [join(folder, 'prepare.sh'), 'localhost'])).rejects.toThrow(
      /esiste già/,
    );
    await expect(run('sh', [join(folder, 'prepare.sh'), 'https://x.it'])).rejects.toThrow(/Uso/);
  });

  it('answer only over https, and keep the metrics for themselves', async () => {
    const plain = await fetch(`http://localhost:${HTTP}/chat`, { redirect: 'manual' });
    expect(plain.status).toBe(308);
    expect(plain.headers.get('location')).toBe('https://localhost/chat');

    const page = await fetch(SITE, { headers: { accept: 'text/html' } });
    expect(await page.text()).toContain('<title>JARVIS');
    expect(page.headers.get('strict-transport-security')).toContain('max-age=31536000');
    expect(await (await fetch(`${SITE}/health/ready`)).json()).toEqual({
      status: 'ok',
      checks: { database: 'ok', cache: 'ok' },
    });
    const authorization = `Bearer ${secrets.METRICS_TOKEN}`;
    expect((await fetch(`${SITE}/metrics`, { headers: { authorization } })).status).toBe(404);
  });

  it('answer in the chat word by word, while another process does the work', async () => {
    const { id } = await api.call(API.createConversation, { body: {} });
    const events: { event: RunEvent; at: number }[] = [];
    await api.stream(API.sendMessage, (event) => events.push({ event, at: Date.now() }), {
      params: { id },
      body: { content: 'Ciao JARVIS, raccontami chi sei' },
    });
    expect(events.at(-1)?.event.type).toBe('run.completed');
    const words = events.filter(({ event }) => event.type === 'run.delta');
    expect(words.length).toBeGreaterThan(3);
    // A proxy that keeps the answer until its end would deliver everything at once.
    expect((words.at(-1)?.at ?? 0) - (words[0]?.at ?? 0)).toBeGreaterThan(100);
  });

  it('do not lose a request while the server is replaced', async () => {
    await start('--scale', 'api=2');
    let working = true;
    const outcomes: string[] = [];
    const visitor = async () => {
      while (working) {
        outcomes.push(await api.call(API.getMe).then(() => 'ok', String));
        await sleep(100);
      }
    };
    const visitors = Promise.all([visitor(), visitor(), visitor()]);
    await start('--scale', 'api=2', '--force-recreate', '--no-deps', 'api');
    working = false;
    await visitors;
    expect(outcomes.length).toBeGreaterThan(50);
    expect(outcomes.filter((outcome) => outcome !== 'ok')).toEqual([]);
    await start('--scale', 'api=1');
  }, 120_000);

  it('give the server no more power than it needs', async () => {
    for (const service of ['api', 'worker']) {
      expect((await inside(service, 'id', '-un')).trim()).toBe('node');
      await expect(inside(service, 'touch', '/app/dist/new')).rejects.toThrow(/Read-only/);
      expect(await inside(service, 'cat', '/proc/1/status')).toContain('CapEff:\t0000000000000000');
    }
    // The database cannot be reached from outside, nor can it reach the outside.
    const ports = await compose('ps', '--format', '{{.Service}} {{.Ports}}');
    expect(ports).not.toMatch(/^(db|redis|worker|backup) .*->/m);
    await expect(
      inside('db', 'timeout', '3', 'bash', '-c', 'exec 3<>/dev/tcp/1.1.1.1/443'),
    ).rejects.toThrow();
  });
});

describe('the copies of the database', () => {
  const copies = () => readdirSync(join(folder, 'backups')).sort();
  const makeCopy = async () => {
    const before = copies();
    await inside('backup', 'bash', '/scripts/backup.sh');
    const [made] = copies().filter((name) => !before.includes(name));
    return made ?? '';
  };

  it('are made at the start, encrypted, and can be read only with the passphrase', async () => {
    expect(copies()).toHaveLength(1);
    const content = readFileSync(join(folder, 'backups', copies()[0] ?? ''));
    expect(content.subarray(0, 8).toString()).toBe('Salted__');
    expect(content.includes('PGDMP')).toBe(false);
    await expect(
      inside(
        '--env',
        'BACKUP_PASSPHRASE=sbagliata',
        'backup',
        'bash',
        '-c',
        [
          'openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BACKUP_PASSPHRASE',
          `-in /backups/${copies()[0]} | pg_restore --list`,
        ].join(' '),
      ),
    ).rejects.toThrow();
  });

  it('bring back what was lost, without deleting anything', async () => {
    const todo = await api.call(API.createTodo, { body: { title: 'Da ritrovare' } });
    // Names have the time in them, to the second.
    await sleep(1_100);
    const copy = await makeCopy();
    await api.call(API.deleteTodo, { params: { id: todo.id } });
    await api.call(API.createTodo, { body: { title: 'Scritta dopo la copia' } });

    const restore = () => inside('backup', 'bash', '/scripts/restore.sh', copy);
    await expect(restore()).rejects.toThrow(/in uso/);
    await compose('stop', 'api', 'worker');
    const report = await restore();
    await start();
    expect(await titles()).toEqual(['Da ritrovare']);

    const aside = /si chiama ora (\w+)\./.exec(report)?.[1] ?? '';
    const kept = await inside(
      'db',
      'psql',
      '-U',
      'jarvis',
      '-Atc',
      'select title from todos',
      aside,
    );
    expect(kept.trim()).toBe('Scritta dopo la copia');
  }, 120_000);

  it('do not count when they fail, and leave the good ones in their place', async () => {
    const before = copies();
    await expect(
      inside('--env', 'PGPASSWORD=sbagliata', 'backup', 'bash', '/scripts/backup.sh'),
    ).rejects.toThrow(/password authentication failed/);
    expect(copies().filter((name) => name.endsWith('.enc'))).toEqual(before);
  });
});

describe('the monitoring', () => {
  interface Answer<T> {
    status: string;
    data: T;
  }
  const signIn = () => ({
    authorization: `Basic ${Buffer.from(`admin:${secrets.GRAFANA_PASSWORD}`).toString('base64')}`,
  });
  const grafana = async <T>(path: string): Promise<T> => {
    const answer = await fetch(`http://localhost:${GRAFANA}${path}`, { headers: signIn() });
    if (!answer.ok) throw new Error(`${path}: ${answer.status} ${await answer.text()}`);
    return (await answer.json()) as T;
  };
  const prometheus = <T>(path: string) =>
    grafana<Answer<T>>(`/api/datasources/proxy/uid/prometheus/api/v1/${path}`);

  beforeAll(async () => {
    await compose('--profile', 'monitoring', 'up', '--detach', '--wait');
  }, 120_000);

  it('reads both processes, and knows where to send its alerts', async () => {
    interface Targets {
      activeTargets: { labels: { job: string }; health: string }[];
    }
    await expect
      .poll(
        async () =>
          (await prometheus<Targets>('targets')).data.activeTargets
            .map(({ labels, health }) => `${labels.job} ${health}`)
            .sort(),
        { timeout: 60_000, interval: 2_000 },
      )
      .toEqual(['api up', 'worker up']);
    const rules = await prometheus<{ groups: { rules: { health: string }[] }[] }>('rules');
    expect(rules.data.groups.flatMap((group) => group.rules)).toHaveLength(8);
    const { data } = await prometheus<{ activeAlertmanagers: unknown[] }>('alertmanagers');
    expect(data.activeAlertmanagers).toHaveLength(1);
    await inside('alertmanager', 'amtool', 'check-config', '/etc/alertmanager/alertmanager.yml');
  }, 90_000);

  it('has a dashboard whose questions all make sense', async () => {
    const { dashboard } = await grafana<{ dashboard: { title: string; panels: unknown[] } }>(
      '/api/dashboards/uid/jarvis',
    );
    expect(dashboard.title).toBe('JARVIS');
    const questions = [...readFileSync(DASHBOARD, 'utf8').matchAll(/"expr": (".*"),?$/gm)].map(
      ([, text]) =>
        (JSON.parse(text ?? '""') as string).replaceAll(/\$__(?:rate_)?(?:interval|range)/g, '1h'),
    );
    expect(questions.length).toBeGreaterThan(15);
    for (const question of questions) {
      const answer = await prometheus(`query?query=${encodeURIComponent(question)}`);
      expect(answer.status, question).toBe('success');
    }
  });
});
