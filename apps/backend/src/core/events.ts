import type { Logger } from '@jarvis/shared';
import type { UserEvent } from '@jarvis/types';
import type { EventBus } from './bus';

/** Live events for the devices of one user. They are hints: the database is the truth. */
export class UserEvents {
  constructor(
    private readonly bus: EventBus,
    private readonly logger: Logger,
  ) {}

  publish(userId: string, event: UserEvent): void {
    this.bus.publish(`user:${userId}`, JSON.stringify(event)).catch((error: unknown) => {
      this.logger.warn({ err: error, type: event.type }, 'event not published');
    });
  }

  subscribe(userId: string, listener: (event: UserEvent) => void): Promise<() => void> {
    return this.bus.subscribe(`user:${userId}`, (message) =>
      listener(JSON.parse(message) as UserEvent),
    );
  }
}
