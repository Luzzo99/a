import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { ChatModel, WebSearchProvider } from '@jarvis/ai-engine';
import { z } from 'zod';

const flag = (fallback: boolean) =>
  z
    .enum(['true', 'false', '1', '0'])
    .default(fallback ? 'true' : 'false')
    .transform((value) => value === 'true' || value === '1');

const integer = (fallback: number, min = 0) => z.coerce.number().int().min(min).default(fallback);

/** Empty strings come from `KEY=` lines in .env files and mean "not set". */
const optional = z
  .string()
  .trim()
  .transform((value) => value || undefined)
  .optional();

const webPage = z.url({ protocol: /^https?$/ });

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: integer(3000, 0),
  /** Address of this server as seen by phones and by OAuth providers. Render tells its own. */
  PUBLIC_URL: optional.pipe(z.url().optional()),
  /** `api` serves requests, `worker` runs jobs, `all` does both. */
  ROLE: z.enum(['all', 'api', 'worker']).default('all'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
  /** For a server without a terminal. Empty is the terminal. */
  LOG_FILE: optional,
  /**
   * Addresses or networks of the reverse proxies in front of the server, separated by commas. Only
   * they may say who the client is. `uniquelocal` stands for the private networks.
   */
  TRUSTED_PROXIES: optional,
  CORS_ORIGINS: optional,
  APP_SCHEME: z
    .string()
    .regex(/^[a-z][a-z0-9+.-]*$/)
    .default('jarvis'),

  /** Folder with the web version of the app. Without it the server answers only to the app. */
  WEB_DIR: optional,

  DATABASE_URL: optional,
  DATABASE_POOL: integer(15, 1),
  REDIS_URL: optional,
  DATA_DIR: z.string().default('.data'),
  /** Of the embedded database. Empty is a folder in `DATA_DIR`. */
  BACKUP_DIR: optional,

  JWT_SECRET: optional,
  /** `id:base64key[,id:base64key]`. The first key encrypts, the others only decrypt. */
  ENCRYPTION_KEYS: optional,

  AI_PROVIDER: optional.pipe(z.enum(['openai', 'claude', 'demo']).optional()),
  /** How Claude Code is started: a program, or the script of one. */
  CLAUDE_COMMAND: z.string().default('claude'),
  /** Empty is the model that Claude Code chooses for the plan of the person. */
  CLAUDE_MODEL: optional,
  CLAUDE_MODEL_FAST: z.string().default('haiku'),
  CLAUDE_MODEL_SEARCH: z.string().default('sonnet'),
  OPENAI_API_KEY: optional,
  OPENAI_BASE_URL: optional,
  OPENAI_MODEL_SMART: z.string().default('gpt-6.2-sol'),
  OPENAI_MODEL_FAST: z.string().default('gpt-6-luna'),
  OPENAI_REASONING: flag(true),
  OPENAI_IMAGES: flag(true),
  OPENAI_MODEL_EMBEDDING: z.string().default('text-embedding-3-small'),
  OPENAI_MODEL_REALTIME: z.string().default('gpt-realtime-2.1'),
  OPENAI_MODEL_TRANSCRIPTION: z.string().default('gpt-4o-mini-transcribe'),
  OPENAI_MODEL_SPEECH: z.string().default('gpt-4o-mini-tts'),

  MAX_ACCOUNTS: optional.pipe(z.coerce.number<string>().int().min(1).optional()),
  /** Empty depends on who pays: see `DAILY_TOKENS`. */
  FREE_DAILY_TOKENS: optional.pipe(z.coerce.number<string>().int().min(0).optional()),
  FREE_DAILY_VOICE_SECONDS: integer(600),
  PRO_DAILY_TOKENS: integer(5_000_000),
  PRO_DAILY_VOICE_SECONDS: integer(7_200),
  /** Requests per minute allowed to one user or, before login, to one address. */
  RATE_LIMIT_PER_MINUTE: integer(240, 1),

  GOOGLE_CLIENT_ID: optional,
  GOOGLE_CLIENT_SECRET: optional,
  /** Lets integrations reach private addresses. Only for a server installed at home. */
  ALLOW_PRIVATE_INTEGRATIONS: flag(false),

  SMTP_URL: optional,
  MAIL_FROM: z.string().default('JARVIS <no-reply@localhost>'),

  APNS_KEY: optional,
  APNS_KEY_ID: optional,
  APNS_TEAM_ID: optional,
  APNS_BUNDLE_ID: optional,
  /** Service account JSON, plain or base64. */
  FCM_SERVICE_ACCOUNT: optional,

  /** What the app shows about whoever runs the server. The stores ask for all three. */
  PRIVACY_URL: optional.pipe(webPage.optional()),
  TERMS_URL: optional.pipe(webPage.optional()),
  SUPPORT_EMAIL: optional.pipe(z.email().optional()),

  METRICS_TOKEN: optional,
});

/**
 * What an account can use in a day. With the plan of a person there is nothing to pay, and the plan
 * has its own limits: this one only stops a work that never ends.
 */
const DAILY_TOKENS = { openai: 300_000, demo: 300_000, claude: 10_000_000 };

type Env = z.output<typeof EnvSchema>;
export const ENV_NAMES = Object.keys(EnvSchema.shape);

export interface PlanLimits {
  tokens: number;
  voiceSeconds: number;
}

export interface Config {
  env: Env['NODE_ENV'];
  version: string;
  host: string;
  port: number;
  publicUrl: string;
  role: Env['ROLE'];
  /** True only for the server that runs inside the page of the app: see `apps/page`. */
  standalone: boolean;
  logLevel: Env['LOG_LEVEL'];
  logFile: string | null;
  trustedProxies: string[];
  corsOrigins: string[];
  webDir: string | null;
  appScheme: string;
  /** What the server writes on its own disk. */
  dataDir: string;
  database:
    | { kind: 'postgres'; url: string; pool: number }
    /** Embedded: it has its files in a folder, and its copies in another one. */
    | { kind: 'pglite'; dir: string; copies: string };
  redisUrl: string | null;
  jwtSecret: Uint8Array;
  encryptionKeys: { id: string; key: Buffer }[];
  ai:
    | { provider: 'demo' }
    /** With the plan of the only person of this server, through the Claude Code of its computer. */
    | {
        provider: 'claude';
        command: string[];
        /** Where it works, with nothing else inside. */
        folder: string;
        models: { chosen: string | null; quick: string; default: string };
      }
    /** Through the page that holds the server, which brings the model with it. */
    | {
        provider: 'claude';
        model: ChatModel;
        webSearch: WebSearchProvider | null;
        /** How many photos it can look at together. */
        photos: number;
      }
    | {
        provider: 'openai';
        apiKey: string;
        baseUrl: string | undefined;
        reasoning: boolean;
        images: boolean;
        models: {
          smart: string;
          fast: string;
          embedding: string;
          realtime: string;
          transcription: string;
          speech: string;
        };
      };
  maxAccounts: number | null;
  limits: { free: PlanLimits; pro: PlanLimits };
  rateLimitPerMinute: number;
  google: { clientId: string; clientSecret: string } | null;
  allowPrivateIntegrations: boolean;
  mail: { smtpUrl: string; from: string } | null;
  apns: { key: string; keyId: string; teamId: string; bundleId: string } | null;
  fcm: { projectId: string; clientEmail: string; privateKey: string } | null;
  contacts: { privacyUrl: string | null; termsUrl: string | null; supportEmail: string | null };
  metricsToken: string | null;
}

export class ConfigError extends Error {}

const ServiceAccountSchema = z.object({
  project_id: z.string(),
  client_email: z.string(),
  private_key: z.string(),
});

function decodeMaybeBase64(value: string, marker: string): string {
  return value.includes(marker)
    ? value.replaceAll('\\n', '\n')
    : Buffer.from(value, 'base64').toString('utf8');
}

function parseEncryptionKeys(value: string): Config['encryptionKeys'] {
  return value.split(',').map((entry) => {
    // Hosting services can generate a key, but not write the id in front of it.
    const [id, encoded] = entry.includes(':') ? entry.trim().split(':') : ['0', entry.trim()];
    const key = Buffer.from(encoded ?? '', 'base64');
    if (!id || !/^[\w-]{1,16}$/.test(id) || key.length !== 32) {
      throw new ConfigError(
        'ENCRYPTION_KEYS deve avere la forma id:chiave, con chiavi di 32 byte in base64',
      );
    }
    return { id, key };
  });
}

/**
 * Keys generated once for local development, so that sessions and connected accounts survive a
 * restart. Production refuses to start without explicit keys.
 */
function developmentSecrets(dataDir: string): { jwtSecret: string; encryptionKeys: string } {
  const file = resolve(dataDir, 'dev-secrets.json');
  if (existsSync(file)) {
    return JSON.parse(readFileSync(file, 'utf8')) as ReturnType<typeof developmentSecrets>;
  }
  const secrets = {
    jwtSecret: randomBytes(48).toString('base64'),
    encryptionKeys: `dev:${randomBytes(32).toString('base64')}`,
  };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(secrets, null, 2), { mode: 0o600 });
  return secrets;
}

function list(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function allOrNothing<K extends string>(
  name: string,
  values: Record<K, string | undefined>,
): Record<K, string> | null {
  const entries = Object.entries<string | undefined>(values);
  const missing = entries.filter(([, value]) => !value).map(([key]) => key);
  if (missing.length === entries.length) return null;
  if (missing.length > 0) {
    throw new ConfigError(`Configurazione ${name} incompleta: manca ${missing.join(', ')}`);
  }
  return values as Record<K, string>;
}

function webApp(directory: string): string {
  const path = resolve(directory);
  if (!existsSync(join(path, 'index.html'))) {
    throw new ConfigError(`WEB_DIR non contiene la versione web dell'app: ${path}`);
  }
  return path;
}

/** The address of the computer itself, where nobody can listen to what is said. */
function isLocal(address: string): boolean {
  return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(address).hostname);
}

function aiConfig(env: Env, provider: Config['ai']['provider']): Config['ai'] {
  if (provider === 'demo') return { provider };
  if (provider === 'claude') {
    const { CLAUDE_COMMAND: command } = env;
    return {
      provider,
      command: /\.[cm]?js$/i.test(command) ? [process.execPath, command] : [command],
      folder: resolve(env.DATA_DIR, 'claude-work'),
      models: {
        chosen: env.CLAUDE_MODEL ?? null,
        quick: env.CLAUDE_MODEL_FAST,
        default: env.CLAUDE_MODEL_SEARCH,
      },
    };
  }
  return {
    provider,
    apiKey: env.OPENAI_API_KEY as string,
    baseUrl: env.OPENAI_BASE_URL,
    reasoning: env.OPENAI_REASONING,
    images: env.OPENAI_IMAGES,
    models: {
      smart: env.OPENAI_MODEL_SMART,
      fast: env.OPENAI_MODEL_FAST,
      embedding: env.OPENAI_MODEL_EMBEDDING,
      realtime: env.OPENAI_MODEL_REALTIME,
      transcription: env.OPENAI_MODEL_TRANSCRIPTION,
      speech: env.OPENAI_MODEL_SPEECH,
    },
  };
}

export function loadConfig(source: NodeJS.ProcessEnv, version = '0.1.0'): Config {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    throw new ConfigError(`Configurazione non valida\n${z.prettifyError(parsed.error)}`);
  }
  const env = parsed.data;
  const production = env.NODE_ENV === 'production';
  const publicUrl = env.PUBLIC_URL ?? source.RENDER_EXTERNAL_URL ?? 'http://localhost:3000';

  if (production) {
    const missing = (['JWT_SECRET', 'ENCRYPTION_KEYS'] as const).filter((key) => !env[key]);
    if (missing.length > 0) {
      throw new ConfigError(`In produzione mancano: ${missing.join(', ')}`);
    }
    // The server of one person, on their own computer, needs no other program.
    const personal = env.MAX_ACCOUNTS === 1;
    if (!env.DATABASE_URL && !personal) {
      throw new ConfigError(
        'In produzione serve DATABASE_URL. Il database incorporato basta per una persona sola: MAX_ACCOUNTS=1',
      );
    }
    if (!publicUrl.startsWith('https://') && !(personal && isLocal(publicUrl))) {
      throw new ConfigError('In produzione PUBLIC_URL deve usare https');
    }
  }
  if (env.ROLE !== 'all' && !(env.REDIS_URL && env.DATABASE_URL)) {
    throw new ConfigError(
      `ROLE=${env.ROLE} divide il lavoro fra più processi: servono DATABASE_URL e REDIS_URL`,
    );
  }

  // "demo" in place of the key helps who can fill only that field of a form.
  const wanted = env.OPENAI_API_KEY === 'demo' ? 'demo' : env.AI_PROVIDER;
  const provider = wanted ?? (env.OPENAI_API_KEY ? 'openai' : 'demo');
  if (provider === 'openai' && !env.OPENAI_API_KEY) {
    throw new ConfigError('AI_PROVIDER=openai richiede OPENAI_API_KEY');
  }
  if (provider === 'claude' && env.MAX_ACCOUNTS !== 1) {
    throw new ConfigError(
      'AI_PROVIDER=claude usa il piano Claude di una persona, che vale solo per lei: serve MAX_ACCOUNTS=1',
    );
  }
  if (provider === 'demo' && production && !wanted) {
    throw new ConfigError(
      'In produzione serve OPENAI_API_KEY, oppure AI_PROVIDER=claude. Per provare senza intelligenza artificiale scrivi AI_PROVIDER=demo',
    );
  }

  const development =
    env.JWT_SECRET && env.ENCRYPTION_KEYS ? null : developmentSecrets(env.DATA_DIR);
  const jwtSecret = env.JWT_SECRET ?? development?.jwtSecret ?? '';
  if (jwtSecret.length < 32) {
    throw new ConfigError('JWT_SECRET deve avere almeno 32 caratteri');
  }

  const google = allOrNothing('Google', {
    GOOGLE_CLIENT_ID: env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: env.GOOGLE_CLIENT_SECRET,
  });
  const apns = allOrNothing('APNs', {
    APNS_KEY: env.APNS_KEY,
    APNS_KEY_ID: env.APNS_KEY_ID,
    APNS_TEAM_ID: env.APNS_TEAM_ID,
    APNS_BUNDLE_ID: env.APNS_BUNDLE_ID,
  });
  let fcm: Config['fcm'] = null;
  if (env.FCM_SERVICE_ACCOUNT) {
    try {
      const account = ServiceAccountSchema.parse(
        JSON.parse(
          env.FCM_SERVICE_ACCOUNT.startsWith('{')
            ? env.FCM_SERVICE_ACCOUNT
            : Buffer.from(env.FCM_SERVICE_ACCOUNT, 'base64').toString('utf8'),
        ),
      );
      fcm = {
        projectId: account.project_id,
        clientEmail: account.client_email,
        privateKey: account.private_key,
      };
    } catch {
      // The parser's message would quote the private key.
      throw new ConfigError('FCM_SERVICE_ACCOUNT non è un account di servizio valido');
    }
  }

  const dataDir = resolve(env.DATA_DIR);
  return {
    env: env.NODE_ENV,
    version,
    host: env.HOST,
    port: env.PORT,
    publicUrl: publicUrl.replace(/\/+$/, ''),
    role: env.ROLE,
    standalone: false,
    logLevel: env.LOG_LEVEL,
    logFile: env.LOG_FILE ? resolve(env.LOG_FILE) : null,
    trustedProxies: list(env.TRUSTED_PROXIES),
    corsOrigins: list(env.CORS_ORIGINS),
    webDir: env.WEB_DIR ? webApp(env.WEB_DIR) : null,
    appScheme: env.APP_SCHEME,
    dataDir,
    database: env.DATABASE_URL
      ? { kind: 'postgres', url: env.DATABASE_URL, pool: env.DATABASE_POOL }
      : {
          kind: 'pglite',
          dir: join(dataDir, 'pglite'),
          copies: resolve(env.BACKUP_DIR ?? join(dataDir, 'backups')),
        },
    redisUrl: env.REDIS_URL ?? null,
    jwtSecret: new TextEncoder().encode(jwtSecret),
    encryptionKeys: parseEncryptionKeys(env.ENCRYPTION_KEYS ?? development?.encryptionKeys ?? ''),
    ai: aiConfig(env, provider),
    maxAccounts: env.MAX_ACCOUNTS ?? null,
    limits: {
      free: {
        tokens: env.FREE_DAILY_TOKENS ?? DAILY_TOKENS[provider],
        voiceSeconds: env.FREE_DAILY_VOICE_SECONDS,
      },
      pro: { tokens: env.PRO_DAILY_TOKENS, voiceSeconds: env.PRO_DAILY_VOICE_SECONDS },
    },
    rateLimitPerMinute: env.RATE_LIMIT_PER_MINUTE,
    google: google && {
      clientId: google.GOOGLE_CLIENT_ID,
      clientSecret: google.GOOGLE_CLIENT_SECRET,
    },
    allowPrivateIntegrations: env.ALLOW_PRIVATE_INTEGRATIONS,
    mail: env.SMTP_URL ? { smtpUrl: env.SMTP_URL, from: env.MAIL_FROM } : null,
    apns: apns && {
      key: decodeMaybeBase64(apns.APNS_KEY, 'BEGIN'),
      keyId: apns.APNS_KEY_ID,
      teamId: apns.APNS_TEAM_ID,
      bundleId: apns.APNS_BUNDLE_ID,
    },
    fcm,
    contacts: {
      privacyUrl: env.PRIVACY_URL ?? null,
      termsUrl: env.TERMS_URL ?? null,
      supportEmail: env.SUPPORT_EMAIL ?? null,
    },
    metricsToken: env.METRICS_TOKEN ?? null,
  };
}
