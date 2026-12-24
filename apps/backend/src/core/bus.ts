import type { Logger } from '@jarvis/shared';
import type { Redis } from 'ioredis';

type Listener = (message: string) => void;

/** Fire-and-forget messages between requests and workers, also across server instances. */
export interface EventBus {
  publish(channel: string, message: string): Promise<void>;
  /** Resolves when the subscription is active: later messages are not lost. */
  subscribe(channel: string, listener: Listener): Promise<() => void>;
  close(): Promise<void>;
}

class Listeners {
  private readonly channels = new Map<string, Set<Listener>>();

  constructor(private readonly logger: Logger) {}

  add(channel: string, listener: Listener): boolean {
    const existing = this.channels.get(channel);
    if (existing) {
      existing.add(listener);
      return false;
    }
    this.channels.set(channel, new Set([listener]));
    return true;
  }

  /** Returns true when nobody listens to the channel any more. */
  remove(channel: string, listener: Listener): boolean {
    const listeners = this.channels.get(channel);
    if (!listeners?.delete(listener) || listeners.size > 0) return false;
    this.channels.delete(channel);
    return true;
  }

  emit(channel: string, message: string): void {
    for (const listener of [...(this.channels.get(channel) ?? [])]) {
      try {
        listener(message);
      } catch (error) {
        this.logger.error({ err: error, channel }, 'event listener failed');
      }
    }
  }

  clear(): void {
    this.channels.clear();
  }
}

export class MemoryEventBus implements EventBus {
  private readonly listeners: Listeners;

  constructor(logger: Logger) {
    this.listeners = new Listeners(logger);
  }

  async publish(channel: string, message: string) {
    this.listeners.emit(channel, message);
  }

  async subscribe(channel: string, listener: Listener) {
    this.listeners.add(channel, listener);
    return () => {
      this.listeners.remove(channel, listener);
    };
  }

  async close() {
    this.listeners.clear();
  }
}

/** Redis pub/sub. A connection that subscribes cannot do anything else, hence the second one. */
export class RedisEventBus implements EventBus {
  private readonly listeners: Listeners;

  constructor(
    private readonly publisher: Redis,
    private readonly subscriber: Redis,
    private readonly logger: Logger,
  ) {
    this.listeners = new Listeners(logger);
    subscriber.on('message', (channel: string, message: string) => {
      this.listeners.emit(channel, message);
    });
  }

  async publish(channel: string, message: string) {
    await this.publisher.publish(channel, message);
  }

  async subscribe(channel: string, listener: Listener) {
    // Subscribing twice is harmless and also waits for a subscription still being set up.
    this.listeners.add(channel, listener);
    await this.subscriber.subscribe(channel);
    return () => {
      if (!this.listeners.remove(channel, listener)) return;
      this.subscriber.unsubscribe(channel).catch((error: unknown) => {
        this.logger.warn({ err: error, channel }, 'unsubscribe failed');
      });
    };
  }

  async close() {
    this.listeners.clear();
    await this.subscriber.quit().catch(() => this.subscriber.disconnect());
  }
}
