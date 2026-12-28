import type { ChatModel, WebSearchProvider } from '@jarvis/ai-engine';
import { AppError, silentLogger } from '@jarvis/shared';
import { createContainer } from '../../../backend/src/container';
import type { Config } from '../../../backend/src/core/config';
import type { IsolatedRunner } from '../../../backend/src/core/isolated';
import type { AppLogger } from '../../../backend/src/core/logger';
import type { Database } from '../../../backend/src/database/client';
import { migrate, type Migration } from '../../../backend/src/database/migrator';
import { randomToken } from '../../../backend/src/security/crypto';
import type { SafeFetcher } from '../../../backend/src/security/safe-fetch';
import type { VoiceHome } from '../../../backend/src/voice/natural-voice';
import { PageServer } from './http';

/** One person, with their own Claude plan: these limits only stop something that never ends. */
const LIMITS = { tokens: 2_000_000, voiceSeconds: 0 };
const REQUESTS_PER_MINUTE = 100_000;

/** Nobody else can reach this server: a slow check would only make the page slower to open. */
const PASSWORD_COST = { logN: 10, r: 8, p: 1 };

const fetcher = {
  fetch: async () => {
    throw new AppError('integration_error', 'Da questa pagina non si raggiungono altri siti');
  },
} as unknown as SafeFetcher;

/** The keys of this server, made the first time and kept with its data. */
async function keysOf(db: Database): Promise<Pick<Config, 'jwtSecret' | 'encryptionKeys'>> {
  await db.query(
    'create table if not exists page_keys (name text primary key, value text not null)',
  );
  const key = async (name: string) => {
    await db.query('insert into page_keys values ($1, $2) on conflict do nothing', [
      name,
      randomToken(),
    ]);
    const { rows } = await db.query<{ value: string }>(
      'select value from page_keys where name = $1',
      [name],
    );
    return Buffer.from(rows[0]?.value ?? '', 'base64url');
  };
  return {
    jwtSecret: await key('sessions'),
    encryptionKeys: [{ id: 'page', key: await key('data') }],
  };
}

export interface ServerParts {
  db: Database;
  saved?: () => Promise<void>;
  migrations: Migration[];
  model: ChatModel;
  webSearch: WebSearchProvider | null;
  photos: number;
  isolated: IsolatedRunner;
  voiceHome?: VoiceHome;
  logger?: AppLogger;
}

/** The server of the app, with what a page can give it in place of the network. */
export async function createServer({
  db,
  saved,
  migrations,
  model,
  webSearch,
  photos,
  isolated,
  voiceHome,
  logger = silentLogger as AppLogger,
}: ServerParts) {
  await migrate(db, logger, migrations);
  // What was being done when the page was closed: nobody else can be working on it.
  await db.query(
    `update jobs set state = 'queued', locked_by = null, locked_until = null, dedupe_key = null
     where state = 'running'`,
  );
  const config: Config = {
    env: 'production',
    version: '0.1.0',
    host: '',
    port: 0,
    publicUrl: 'https://jarvis.invalid',
    role: 'all',
    standalone: true,
    logFile: null,
    logLevel: 'error',
    trustedProxies: [],
    corsOrigins: [],
    webDir: null,
    appScheme: 'jarvis',
    dataDir: '',
    database: { kind: 'pglite', dir: '', copies: '' },
    redisUrl: null,
    ...(await keysOf(db)),
    ai: { provider: 'claude', model, webSearch, photos },
    maxAccounts: 1,
    limits: { free: LIMITS, pro: LIMITS },
    rateLimitPerMinute: REQUESTS_PER_MINUTE,
    google: null,
    allowPrivateIntegrations: false,
    mail: null,
    apns: null,
    fcm: null,
    contacts: { privacyUrl: null, termsUrl: null, supportEmail: null },
    metricsToken: null,
  };
  const container = await createContainer(config, {
    db,
    logger,
    isolated,
    voiceHome,
    fetcher,
    passwordCost: PASSWORD_COST,
    pushSenders: {},
    jobs: { concurrency: { interactive: 8, background: 2, documents: 1 }, repeatFailures: false },
    // Titles and memories are asked right after the message they come from, never later by a timer.
    maintenanceDelayMs: 0,
  });
  return { container, server: new PageServer(container, saved) };
}
