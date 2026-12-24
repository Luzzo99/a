/** The subset of pino the packages rely on, so they stay independent from the backend's logger. */
export interface Logger {
  debug(data: object, message?: string): void;
  info(data: object, message?: string): void;
  warn(data: object, message?: string): void;
  error(data: object, message?: string): void;
}

const noop = () => undefined;

export const silentLogger: Logger = { debug: noop, info: noop, warn: noop, error: noop };

export type Clock = () => Date;

export const systemClock: Clock = () => new Date();
