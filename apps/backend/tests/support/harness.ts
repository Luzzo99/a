import { randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { HashEmbeddingModel } from '@jarvis/ai-engine';
import { ApiClient, silentLogger, type HttpFetch } from '@jarvis/shared';
import { API, type AuthResponse, type Message, type RunEvent, type User } from '@jarvis/types';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { pino } from 'pino';
import { createApp } from '../../src/api/app';
import { createContainer, type Container, type ContainerOverrides } from '../../src/container';
import { loadConfig, type Config } from '../../src/core/config';
import { openDatabase, type Database } from '../../src/database/client';
import { migrate } from '../../src/database/migrator';
import type { Mail, Mailer } from '../../src/notifications/mailer';
import { TestModel } from './model';

export const PASSWORD = 'cavallo-batteria-42';

/** A clock that tests can move forward. */
export class TestClock {
  private offset = 0;
  readonly now = () => new Date(Date.now() + this.offset);

  advance(ms: number): void {
    this.offset += ms;
  }

  set(iso: string): void {
    this.offset = Date.parse(iso) - Date.now();
  }
}

export class TestMailer implements Mailer {
  available = true;
  readonly sent: Mail[] = [];

  async send(mail: Mail): Promise<void> {
    this.sent.push(mail);
  }
}

/** Empty database: in memory, or a new one on the server of `TEST_DATABASE_URL`. */
export async function createTestDatabase(): Promise<{ db: Database; drop: () => Promise<void> }> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    const db = await openDatabase({ kind: 'memory' }, silentLogger);
    return { db, drop: async () => undefined };
  }
  const name = `jarvis_test_${randomBytes(6).toString('hex')}`;
  const admin = async (sql: string) => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    await client.query(sql);
    await client.end();
  };
  await admin(`create database ${name}`);
  const target = new URL(url);
  target.pathname = `/${name}`;
  const db = await openDatabase(
    { kind: 'postgres', url: target.toString(), pool: 10 },
    silentLogger,
  );
  return { db, drop: () => admin(`drop database ${name} with (force)`) };
}

export function testConfig(env: Record<string, string> = {}): Config {
  return loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    PUBLIC_URL: 'https://jarvis.test',
    JWT_SECRET: 'a-secret-used-only-by-the-automatic-tests',
    ENCRYPTION_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`,
    RATE_LIMIT_PER_MINUTE: '100000',
    ...(process.env.TEST_REDIS_URL ? { REDIS_URL: process.env.TEST_REDIS_URL } : {}),
    ...env,
  });
}

export interface TestUser {
  user: User;
  password: string;
  tokens: AuthResponse['tokens'];
  api: ApiClient;
  headers: Record<string, string>;
}

export interface HarnessOptions {
  env?: Record<string, string>;
  overrides?: ContainerOverrides;
  /** Starts the job queue. Default true. */
  workers?: boolean;
}

/** The whole server with a scripted model, listening on a local port. */
export class Harness {
  readonly model = new TestModel();
  readonly clock = new TestClock();
  readonly mailer = new TestMailer();
  /** Errors written to the log. Those that a test provokes must be removed with `takeErrors`. */
  private readonly errors: string[] = [];
  container!: Container;
  app!: FastifyInstance;
  url = '';
  private dropDatabase: () => Promise<void> = async () => undefined;

  static async start({ env, overrides, workers = true }: HarnessOptions = {}): Promise<Harness> {
    const harness = new Harness();
    const { db, drop } = await createTestDatabase();
    harness.dropDatabase = drop;
    await migrate(db, silentLogger);
    harness.container = await createContainer(testConfig(env), {
      db,
      logger: pino({ level: 'error' }, { write: (line) => void harness.errors.push(line) }),
      clock: harness.clock.now,
      model: harness.model,
      embeddings: new HashEmbeddingModel(1536),
      mailer: harness.mailer,
      passwordCost: { logN: 10, r: 8, p: 1 },
      jobs: { pollMs: 50, retryBaseMs: 1 },
      maintenanceDelayMs: 0,
      deviceWait: { waitMs: 2_000, notifyAfterMs: 50 },
      ...overrides,
    });
    harness.app = await createApp(harness.container);
    await harness.app.listen({ host: '127.0.0.1', port: 0 });
    harness.url = `http://127.0.0.1:${(harness.app.server.address() as AddressInfo).port}`;
    if (workers) harness.container.jobs.start();
    return harness;
  }

  /** Fails when the server logged an error that no test was expecting. */
  async close(): Promise<void> {
    await this.app.close();
    await this.container.close(1_000);
    await this.dropDatabase();
    if (this.errors.length > 0) throw new Error(`Unexpected errors:\n${this.errors.join('')}`);
  }

  takeErrors(): string[] {
    return this.errors.splice(0);
  }

  get db(): Database {
    return this.container.db;
  }

  client(accessToken: string | null = null): ApiClient {
    return new ApiClient({
      baseUrl: () => this.url,
      fetch: fetch as unknown as HttpFetch,
      accessToken: async () => accessToken,
    });
  }

  async signUp(
    input: { email?: string; displayName?: string; timezone?: string; locale?: 'it' | 'en' } = {},
  ): Promise<TestUser> {
    const answer = await this.client().call(API.register, {
      body: {
        email: `${randomUUID()}@example.com`,
        displayName: 'Mario',
        password: PASSWORD,
        device: { name: 'iPhone di prova', platform: 'ios' },
        ...input,
      },
    });
    return this.asUser(answer);
  }

  asUser({ user, tokens }: AuthResponse, password = PASSWORD): TestUser {
    return {
      user,
      password,
      tokens,
      api: this.client(tokens.accessToken),
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    };
  }

  /** Waits until no job is running or ready to run. */
  idle(): Promise<void> {
    return this.container.jobs.idle();
  }

  /** Sends a message and collects the events until the run stops. */
  async say(
    { api }: TestUser,
    content: string,
    conversationId?: string,
  ): Promise<{ conversationId: string; runId: string; events: RunEvent[]; last: RunEvent }> {
    const id = conversationId ?? (await api.call(API.createConversation, { body: {} })).id;
    const events: RunEvent[] = [];
    await api.stream(API.sendMessage, (event) => events.push(event), {
      params: { id },
      body: { content },
    });
    const last = events.at(-1) as RunEvent;
    return { conversationId: id, runId: last.runId, events, last };
  }
}

/** The final answer, or a readable failure. */
export function answerOf(event: RunEvent): Message {
  if (event.type !== 'run.completed' || !event.message) {
    throw new Error(`Run not completed: ${JSON.stringify(event)}`);
  }
  return event.message;
}
