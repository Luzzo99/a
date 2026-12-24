import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { ApiClient, silentLogger, type HttpFetch } from '@jarvis/shared';
import { API, type AuthResponse } from '@jarvis/types';
import { openDatabase, type Database } from '../../apps/backend/src/database/client';
import { PASSWORD, randomAddress } from '../../apps/backend/tests/support/harness';

const PROGRAM = fileURLToPath(new URL('../../apps/backend/dist/main.js', import.meta.url));

/** A free port of this computer. */
async function freePort(): Promise<number> {
  const probe = createServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => probe.once('listening', resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

export interface Person {
  id: string;
  email: string;
  token: string;
  tokens: AuthResponse['tokens'];
  api: ApiClient;
}

/**
 * The compiled server in a process of its own, with the settings of production. With
 * TEST_DATABASE_URL and TEST_REDIS_URL it uses real services, otherwise the ones inside it.
 */
export class CompiledServer {
  /** Everything it has written. */
  log = '';
  /** Null when the database is inside the process. */
  db: Database | null = null;
  private readonly metricsToken = randomBytes(24).toString('hex');
  private process!: ChildProcess;
  private clean: () => Promise<void> = async () => undefined;

  private constructor(readonly url: string) {}

  static async start(env: Record<string, string> = {}): Promise<CompiledServer> {
    if (!existsSync(PROGRAM)) {
      throw new Error('The compiled server is missing: pnpm --filter @jarvis/backend build');
    }
    const port = await freePort();
    const server = new CompiledServer(`http://127.0.0.1:${port}`);
    const storage = await server.prepareStorage();
    server.process = spawn(process.execPath, ['--enable-source-maps', PROGRAM], {
      env: {
        PATH: process.env.PATH,
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: String(port),
        PUBLIC_URL: 'https://jarvis.example.com',
        JWT_SECRET: randomBytes(48).toString('base64url'),
        ENCRYPTION_KEYS: `k1:${randomBytes(32).toString('base64')}`,
        AI_PROVIDER: 'demo',
        // The tests choose the address each person comes from.
        TRUSTED_PROXIES: 'loopback',
        METRICS_TOKEN: server.metricsToken,
        ...storage,
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (const stream of [server.process.stdout, server.process.stderr]) {
      stream?.on('data', (chunk: Buffer) => (server.log += chunk.toString()));
    }
    await server.ready();
    return server;
  }

  private async prepareStorage(): Promise<Record<string, string>> {
    const { TEST_DATABASE_URL: database, TEST_REDIS_URL: redis } = process.env;
    if (!database || !redis) {
      const folder = mkdtempSync(join(tmpdir(), 'jarvis-server-'));
      this.clean = async () => rmSync(folder, { recursive: true, force: true });
      return { DATA_DIR: folder };
    }
    const name = `jarvis_test_${randomBytes(6).toString('hex')}`;
    const open = (url: string) => openDatabase({ kind: 'postgres', url, pool: 4 }, silentLogger);
    const admin = await open(database);
    await admin.query(`create database ${name}`);
    const url = new URL(database);
    url.pathname = `/${name}`;
    this.db = await open(url.toString());
    this.clean = async () => {
      await this.db?.close();
      await admin.query(`drop database ${name} with (force)`);
      await admin.close();
    };
    return { DATABASE_URL: url.toString(), REDIS_URL: `${redis}?keyPrefix=${randomUUID()}:` };
  }

  private async ready(): Promise<void> {
    for (let turn = 0; turn < 300; turn += 1) {
      if (this.process.exitCode !== null) break;
      const answer = await fetch(`${this.url}/health/ready`).catch(() => null);
      if (answer?.ok) return;
      await sleep(100);
    }
    throw new Error(`The server did not start:\n${this.log}`);
  }

  get running(): boolean {
    return this.process.exitCode === null && this.process.signalCode === null;
  }

  async stop(): Promise<void> {
    const ended = new Promise((resolve) => this.process.once('exit', resolve));
    if (this.running) {
      this.process.kill('SIGTERM');
      await ended;
    }
    await this.clean();
  }

  client(token: string | null = null, ip = '198.51.100.1'): ApiClient {
    const send = (url: string, init: RequestInit) =>
      fetch(url, { ...init, headers: { ...init.headers, 'x-forwarded-for': ip } });
    return new ApiClient({
      baseUrl: () => this.url,
      fetch: send as unknown as HttpFetch,
      accessToken: async () => token,
    });
  }

  async signUp(): Promise<Person> {
    // Each person comes from another address: registrations are limited for each one.
    const ip = randomAddress();
    const email = `${randomUUID()}@example.com`;
    const { user, tokens } = await this.client(null, ip).call(API.register, {
      body: {
        email,
        displayName: 'Mario',
        password: PASSWORD,
        device: { name: 'Prova', platform: 'web' },
      },
    });
    const token = tokens.accessToken;
    return { id: user.id, email, token, tokens, api: this.client(token, ip) };
  }

  /** What the server tells the monitoring, by name. */
  async metrics(): Promise<(name: string) => number> {
    const answer = await fetch(`${this.url}/metrics`, {
      headers: { authorization: `Bearer ${this.metricsToken}` },
    });
    const lines = (await answer.text()).split('\n');
    return (name) => Number(lines.find((line) => line.startsWith(`${name} `))?.split(' ')[1]);
  }
}
