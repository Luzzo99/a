import { loadConfig } from './core/config';
import { createLogger } from './core/logger';
import { openDatabase } from './database/client';
import { keeperOf } from './database/keeper';
import { migrate } from './database/migrator';

const config = loadConfig(process.env);
const logger = createLogger(config);
const keeper = keeperOf(config, logger);
const db = await (keeper?.open() ?? openDatabase(config.database, logger));
try {
  const applied = await migrate(db, logger);
  logger.info({ applied: applied.length }, 'database up to date');
} finally {
  await db.close();
  await keeper?.close();
}
