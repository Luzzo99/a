import { createRequire } from 'node:module';
import { redactSecrets } from '@jarvis/shared';
import { pino, type DestinationStream, type Logger as PinoLogger, type LoggerOptions } from 'pino';
import type { Config } from './config';

export type AppLogger = PinoLogger;

/** Logs for people while developing. The image of the server has only the ones for machines. */
function canPrettify(): boolean {
  try {
    createRequire(import.meta.url).resolve('pino-pretty');
    return true;
  } catch {
    return false;
  }
}

/** Structured logger. Bodies, headers and message texts are never logged. */
export function createLogger(
  config: Pick<Config, 'logLevel' | 'env' | 'version'>,
  /** In place of the terminal. */
  file?: DestinationStream,
): AppLogger {
  const options: LoggerOptions = {
    level: config.logLevel,
    base: { service: 'jarvis-backend', version: config.version },
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        '*.password',
        '*.token',
        '*.accessToken',
        '*.refreshToken',
        '*.apiKey',
      ],
      censor: '[RIMOSSO]',
    },
    serializers: {
      err: (error: unknown) => {
        const serialized = pino.stdSerializers.err(error as Error) as unknown;
        if (serialized === null || typeof serialized !== 'object') return serialized;
        const { message, stack, type, code } = serialized as Record<string, unknown>;
        return {
          type,
          code,
          message: typeof message === 'string' ? redactSecrets(message) : message,
          stack: typeof stack === 'string' ? redactSecrets(stack) : stack,
        };
      },
    },
  };
  if (file) return pino(options, file);
  return pino({
    ...options,
    ...(config.env === 'development' && canPrettify()
      ? {
          transport: { target: 'pino-pretty', options: { ignore: 'pid,hostname,service,version' } },
        }
      : {}),
  });
}
