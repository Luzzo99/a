import { createApp } from './api/app';
import { createContainer } from './container';
import { ConfigError, loadConfig } from './core/config';
import { createLogger } from './core/logger';
import { migrate } from './database/migrator';

/** After this time the process ends anyway: the platform would kill it. */
const SHUTDOWN_LIMIT_MS = 28_000;

async function start(): Promise<void> {
  const config = loadConfig(process.env);
  const logger = createLogger(config);
  const container = await createContainer(config, { logger });
  await migrate(container.db, logger);

  if (config.ai.provider === 'demo') {
    logger.warn(
      'Nessuna OPENAI_API_KEY: JARVIS risponde in modalità demo, senza intelligenza artificiale',
    );
  }
  const app = await createApp(container);
  if (config.role !== 'api') container.startWorkers();
  // A worker listens too: its health and metrics are read in the same way.
  await app.listen({ host: config.host, port: config.port });
  logger.info({ port: config.port, role: config.role, ai: config.ai.provider }, 'JARVIS is ready');

  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'shutting down');
    setTimeout(() => {
      logger.error('shutdown took too long');
      process.exit(1);
    }, SHUTDOWN_LIMIT_MS).unref();
    app
      .close()
      .then(() => container.close())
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
}

start().catch((error: unknown) => {
  // The logger may not exist yet.
  process.stderr.write(
    `${error instanceof ConfigError ? error.message : String((error as Error).stack ?? error)}\n`,
  );
  process.exit(1);
});
