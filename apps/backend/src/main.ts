import { readFileSync } from 'node:fs';
import { totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { isAppError } from '@jarvis/shared';
import { createApp } from './api/app';
import { attend, runCommand } from './commands';
import { createContainer } from './container';
import { ConfigError, loadConfig } from './core/config';
import { LogFile } from './core/log-file';
import { createLogger, type AppLogger } from './core/logger';
import { keeperOf } from './database/keeper';
import { migrate } from './database/migrator';
import { earsIn, voiceIn } from './voice/model-folder';

/** After this time the process ends anyway: the platform would kill it. */
const SHUTDOWN_LIMIT_MS = 28_000;
/** While they listen the ears take more than a gigabyte: with less than this nothing else would work. */
const EARS_MEMORY = 4e9;

async function start(): Promise<void> {
  const config = loadConfig(process.env);
  const logger = createLogger(config, config.logFile ? new LogFile(config.logFile) : undefined);
  if (config.logFile) logSurprises(logger);

  const keeper = keeperOf(config, logger);
  const data = await keeper?.open();
  const container = await createContainer(config, {
    logger,
    ...(data && { db: data }),
    // They do one thing at a time: a server for many people would keep them waiting.
    ...(config.maxAccounts === 1 &&
      config.role === 'all' && {
        voiceHome: voiceIn(join(config.dataDir, 'voice')),
        ...(totalmem() > EARS_MEMORY && { earsHome: earsIn(join(config.dataDir, 'ears')) }),
      }),
  });
  await migrate(container.db, logger);

  if (config.ai.provider === 'demo') {
    logger.warn(
      'Nessuna OPENAI_API_KEY: JARVIS risponde in modalità demo, senza intelligenza artificiale',
    );
  }
  const app = await createApp(container);

  let stopping = false;
  const stop = (reason: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ reason }, 'shutting down');
    setTimeout(() => {
      logger.error('shutdown took too long');
      process.exit(1);
    }, SHUTDOWN_LIMIT_MS).unref();
    keeper?.copies.stop();
    app
      .close()
      .then(() => container.close())
      .then(() => keeper?.close())
      .then(
        () => process.exit(0),
        (error: unknown) => {
          logger.error({ err: error }, 'shutdown failed');
          process.exit(1);
        },
      );
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));

  if (keeper && data) attend(keeper, data, container, () => stop('command'));
  if (config.role !== 'api') container.startWorkers();
  // A worker listens too: its health and metrics are read in the same way.
  await app.listen({ host: config.host, port: config.port });
  logger.info({ port: config.port, role: config.role, ai: config.ai.provider }, 'JARVIS is ready');
}

/** What ends the process is usually written in the terminal: here nobody would read it. */
function logSurprises(logger: AppLogger): void {
  process.on('uncaughtException', (error) => {
    logger.fatal({ err: error }, 'unexpected error');
    process.exit(1);
  });
}

function fail(error: unknown): never {
  const known = error instanceof ConfigError || isAppError(error);
  process.stderr.write(`${known ? error.message : String((error as Error).stack ?? error)}\n`);
  process.exit(1);
}

/**
 * What is written there counts more than the variables of the computer, which belong to every
 * program: with the `--env-file` of Node.js it would be the opposite.
 */
function readSettings(file: string): void {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    const isMissing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    throw new ConfigError(
      isMissing
        ? `Il file delle impostazioni non c'è: ${file}`
        : 'Le impostazioni non si leggono: serve un terminale aperto come amministratore',
    );
  }
  Object.assign(process.env, parseEnv(text.replace(/^\uFEFF/, '')));
}

const SETTINGS = '--settings=';
const [settings] = process.argv.filter((word) => word.startsWith(SETTINGS));
const words = process.argv.slice(2).filter((word) => word !== settings);
try {
  if (settings) readSettings(settings.slice(SETTINGS.length));
} catch (error) {
  fail(error);
}
if (words.length > 0) {
  const text = await Promise.resolve()
    .then(() => runCommand(loadConfig(process.env), words))
    .catch(fail);
  process.stdout.write(`${text}\n`, () => process.exit(0));
} else {
  await start().catch((error: unknown) => {
    const { LOG_FILE: file, NODE_ENV } = process.env;
    // The logger may not exist yet.
    if (file) {
      const env = NODE_ENV === 'production' ? 'production' : 'development';
      createLogger({ logLevel: 'error', env, version: '' }, new LogFile(resolve(file))).fatal(
        { err: error },
        'JARVIS did not start',
      );
    }
    fail(error);
  });
}
