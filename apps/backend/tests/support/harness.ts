import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { HashEmbeddingModel } from '@jarvis/ai-engine';
import { ApiClient, silentLogger, type HttpFetch } from '@jarvis/shared';
import {
  API,
  type Approval,
  type Attachment,
  type AuthResponse,
  type Message,
  type RunEvent,
  type User,
} from '@jarvis/types';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { pino } from 'pino';
import { createApp } from '../../src/api/app';
import { createContainer, type Container, type ContainerOverrides } from '../../src/container';
import { loadConfig, type Config } from '../../src/core/config';
import { openDatabase, type Database } from '../../src/database/client';
import { migrate } from '../../src/database/migrator';
import type { Mail, Mailer } from '../../src/notifications/mailer';
import { callTool, TestModel, textIn } from './model';

export const PASSWORD = 'cavallo-batteria-42';

export const randomAddress = () => `10.${[...randomBytes(3)].join('.')}`;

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

/**
 * Refuses the queries that leave the transaction in progress: they take a second connection while
 * the first one waits, and when all the connections are taken the server stops.
 */
function guardTransactions(db: Database): Database {
  const open = new AsyncLocalStorage<{ active: boolean }>();
  const check = () => {
    if (open.getStore()?.active) throw new Error('This query left the transaction in progress');
  };
  return {
    query: async (sql, params) => {
      check();
      return db.query(sql, params);
    },
    transaction: async (task) => {
      check();
      const state = { active: true };
      return db.transaction((tx) =>
        open.run(state, async () => {
          try {
            return await task(tx);
          } finally {
            state.active = false;
          }
        }),
      );
    },
    close: () => db.close(),
  };
}

/** Empty database: in memory, or a new one on the server of `TEST_DATABASE_URL`. */
export async function createTestDatabase(): Promise<{ db: Database; drop: () => Promise<void> }> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    const db = await openDatabase({ kind: 'memory' }, silentLogger);
    return { db: guardTransactions(db), drop: async () => undefined };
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
  return {
    db: guardTransactions(db),
    drop: () => admin(`drop database ${name} with (force)`),
  };
}

export function testConfig(env: Record<string, string> = {}): Config {
  return loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    PUBLIC_URL: 'https://jarvis.test',
    JWT_SECRET: 'a-secret-used-only-by-the-automatic-tests',
    ENCRYPTION_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`,
    RATE_LIMIT_PER_MINUTE: '100000',
    // Lets the tests choose the address they come from.
    TRUSTED_PROXIES: 'loopback',
    ...(process.env.TEST_REDIS_URL
      ? { REDIS_URL: `${process.env.TEST_REDIS_URL}?keyPrefix=${randomUUID()}:` }
      : {}),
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
  /** Uses the AI provider of the configuration instead of the scripted model. */
  configuredAi?: boolean;
  /** Receives everything that the server writes in its log, instead of the errors alone. */
  log?: (line: string) => void;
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

  static async start({
    env,
    overrides,
    workers = true,
    configuredAi = false,
    log,
  }: HarnessOptions = {}): Promise<Harness> {
    const harness = new Harness();
    const { db, drop } = await createTestDatabase();
    harness.dropDatabase = drop;
    await migrate(db, silentLogger);
    harness.container = await createContainer(testConfig(env), {
      db,
      logger: pino(
        { level: log ? 'info' : 'error' },
        {
          write: (line) => {
            log?.(line);
            if (/^\{"level":[56]0/.test(line)) harness.errors.push(line);
          },
        },
      ),
      clock: harness.clock.now,
      ...(configuredAi ? {} : { model: harness.model, embeddings: new HashEmbeddingModel(1536) }),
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

  client(accessToken: string | null = null, ip = '198.51.100.1'): ApiClient {
    const send = (url: string, init: RequestInit) =>
      fetch(url, { ...init, headers: { ...init.headers, 'x-forwarded-for': ip } });
    return new ApiClient({
      baseUrl: () => this.url,
      fetch: send as unknown as HttpFetch,
      accessToken: async () => accessToken,
    });
  }

  async signUp({
    consent = true,
    password = PASSWORD,
    ...input
  }: {
    email?: string;
    password?: string;
    displayName?: string;
    timezone?: string;
    locale?: 'it' | 'en';
    address?: string;
    /** Agrees to the use of the AI, when the server has one that belongs to somebody else. */
    consent?: boolean;
  } = {}): Promise<TestUser> {
    // Each person comes from another address: registrations are limited for each one.
    const answer = await this.client(null, randomAddress()).call(API.register, {
      body: {
        email: `${randomUUID()}@example.com`,
        displayName: 'Mario',
        password,
        device: { name: 'iPhone 17', platform: 'ios' },
        ...input,
      },
    });
    const person = this.asUser(answer, password);
    if (consent && this.container.usage.externalAi) {
      person.user = await person.api.call(API.setAiConsent, { body: { granted: true } });
    }
    return person;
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

  /** Whether JARVIS reads his answers aloud to this person. */
  async readAloud({ api }: TestUser, speakReplies: boolean): Promise<void> {
    const { voice } = await api.call(API.getSettings);
    await api.call(API.updateSettings, { body: { voice: { ...voice, speakReplies } } });
  }

  /** Sends a message and collects the events until the run stops. */
  async say(
    { api }: TestUser,
    content: string,
    conversationId?: string,
    attachments: Pick<Attachment, 'kind' | 'id'>[] = [],
  ): Promise<{ conversationId: string; runId: string; events: RunEvent[]; last: RunEvent }> {
    const id = conversationId ?? (await api.call(API.createConversation, { body: {} })).id;
    const events: RunEvent[] = [];
    await api.stream(API.sendMessage, (event) => events.push(event), {
      params: { id },
      body: { content, attachments: attachments.map(({ kind, id }) => ({ kind, id })) },
    });
    const last = events.at(-1) as RunEvent;
    return { conversationId: id, runId: last.runId, events, last };
  }

  /**
   * Has an agent call one tool. Returns what the tool answered to the model and the confirmations
   * that were asked, which are given only with `approve`.
   */
  async use(
    user: TestUser,
    tool: string,
    args: object,
    options: { agentId?: string; approve?: boolean; text?: string } = {},
  ): Promise<{ output: string; asked: Approval[]; status: string | undefined }> {
    const { id } = await user.api.call(API.createConversation, {
      body: { agentId: options.agentId },
    });
    this.model.reply(callTool(tool, args), 'Fatto.');
    const { last, runId } = await this.say(user, options.text ?? `Usa ${tool}`, id);
    const asked = last.type === 'run.approval_required' ? last.approvals : [];
    if (asked.length > 0 && !options.approve) {
      this.model.reset();
      return { output: '', asked, status: 'waiting' };
    }
    for (const approval of asked) {
      await user.api.call(API.decideApproval, {
        params: { id: approval.id },
        body: { decision: 'approve' },
      });
    }
    await this.idle();
    const events: RunEvent[] = [];
    await user.api.stream(API.watchRun, (event) => events.push(event), { params: { id: runId } });
    const message = answerOf(events.at(-1) as RunEvent);
    return {
      output: textIn(this.model.agentRequests.at(-1)),
      asked,
      status: message.activities[0]?.status,
    };
  }
}

/** The final answer, or a readable failure. */
export function answerOf(event: RunEvent): Message {
  if (event.type !== 'run.completed' || !event.message) {
    throw new Error(`Run not completed: ${JSON.stringify(event)}`);
  }
  return event.message;
}
