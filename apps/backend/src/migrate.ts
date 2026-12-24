import { loadConfig } from './core/config';
import { createLogger } from './core/logger';
import { openDatabase } from './database/client';
import { migrate } from './database/migrator';

const config = loadConfig(process.env);
const logger = createLogger(config);
const db = await openDatabase(config.database, logger);
try {
  const applied = await migrate(db, logger);
  logger.info({ applied: applied.length }, 'database up to date');
} finally {
  await db.close();
}
