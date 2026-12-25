import { AppError, sleep, withTimeout, type Clock } from '@jarvis/shared';
import {
  DEVICE_COMMANDS,
  type DeviceCommand,
  type DeviceCommandArgs,
  type DeviceCommandKind,
  type DeviceCommandResult,
  type DeviceCommandResultRequest,
} from '@jarvis/types';
import type { EventBus } from '../core/bus';
import type { UserEvents } from '../core/events';
import { say } from '../core/language';
import { toJson, type Database } from '../database/client';
import type { NotificationService } from '../notifications/notification-service';

const WAIT_MS = 45_000;
/** An open app answers at once. After this time the phone gets a notification. */
const NOTIFY_AFTER_MS = 4_000;

interface CommandRow {
  id: string;
  user_id: string;
  kind: DeviceCommandKind;
  args: Record<string, unknown>;
  status: 'pending' | 'completed' | 'failed' | 'expired';
  result: unknown;
  error: string | null;
  expires_at: Date;
}

const channelOf = (id: string) => `device-command:${id}`;

function toCommand(row: CommandRow): DeviceCommand {
  return {
    id: row.id,
    kind: row.kind,
    args: row.args,
    expiresAt: row.expires_at.toISOString(),
  };
}

/**
 * Asks the phone to do what only the phone can do, such as reading its calendar. iOS and Android
 * allow it only while the app is open, so there is a short wait and then an honest failure.
 */
export class DeviceBridge {
  constructor(
    private readonly options: {
      db: Database;
      bus: EventBus;
      events: UserEvents;
      notifications: NotificationService;
      clock: Clock;
      waitMs?: number;
      notifyAfterMs?: number;
    },
  ) {}

  async run<K extends DeviceCommandKind>(
    userId: string,
    kind: K,
    args: DeviceCommandArgs<K>,
    signal: AbortSignal,
  ): Promise<DeviceCommandResult<K>> {
    const { db, bus, events, notifications, clock } = this.options;
    const waitMs = this.options.waitMs ?? WAIT_MS;
    const { rows } = await db.query<CommandRow>(
      `insert into device_commands (user_id, kind, args, expires_at)
       values ($1, $2, $3, $4) returning *`,
      [userId, kind, toJson(args), new Date(clock().getTime() + waitMs)],
    );
    const command = rows[0] as CommandRow;

    let answered: () => void = () => undefined;
    const answer = new Promise<void>((resolve) => {
      answered = resolve;
    });
    const unsubscribe = await bus.subscribe(channelOf(command.id), () => answered());
    const stopReminder = new AbortController();
    try {
      events.publish(userId, { type: 'device.command', command: toCommand(command) });
      sleep(this.options.notifyAfterMs ?? NOTIFY_AFTER_MS, stopReminder.signal)
        .then(() =>
          notifications.notify(userId, {
            kind: 'device_command',
            text: (locale) => ({
              title: say(locale, 'JARVIS ha bisogno del telefono', 'JARVIS needs your phone'),
              body: say(
                locale,
                "Apri l'app per completare la richiesta.",
                'Open the app to complete the request.',
              ),
            }),
            data: { screen: 'chat' },
            dedupeKey: `device:${command.id}`,
          }),
        )
        .catch(() => undefined);
      await withTimeout(waitMs, () => answer, signal);
    } catch (error) {
      await db.query(
        `update device_commands set status = 'expired' where id = $1 and status = 'pending'`,
        [command.id],
      );
      if (error instanceof AppError && error.code === 'timeout') {
        throw new AppError(
          'timeout',
          "Il telefono non ha risposto: serve l'app aperta sullo schermo. Prima di riprovare un'operazione che crea qualcosa, controlla che non sia già avvenuta.",
          { retryable: false },
        );
      }
      throw error;
    } finally {
      stopReminder.abort();
      unsubscribe();
    }

    const { rows: finished } = await db.query<CommandRow>(
      'select * from device_commands where id = $1',
      [command.id],
    );
    const outcome = finished[0];
    if (outcome?.status === 'completed') {
      const parsed = DEVICE_COMMANDS[kind].result.safeParse(outcome.result);
      if (parsed.success) return parsed.data as DeviceCommandResult<K>;
    }
    throw new AppError(
      'integration_error',
      outcome?.error ?? 'Il telefono ha risposto in un formato inatteso',
      { retryable: false },
    );
  }

  /** Commands the app has not answered yet, for when it opens after the event was sent. */
  async pending(userId: string): Promise<DeviceCommand[]> {
    const { rows } = await this.options.db.query<CommandRow>(
      `select * from device_commands
       where user_id = $1 and status = 'pending' and expires_at > $2 order by created_at`,
      [userId, this.options.clock()],
    );
    return rows.map(toCommand);
  }

  async resolve(userId: string, id: string, result: DeviceCommandResultRequest): Promise<void> {
    const { db, bus, clock } = this.options;
    const { rowCount } = await db.query(
      `update device_commands set status = $3, result = $4, error = $5
       where user_id = $1 and id = $2 and status = 'pending' and expires_at > $6`,
      [
        userId,
        id,
        result.status,
        result.status === 'completed' ? toJson(result.result ?? null) : null,
        result.status === 'failed' ? result.error : null,
        clock(),
      ],
    );
    if (rowCount === 0) throw new AppError('conflict', 'La richiesta è scaduta o già completata');
    await bus.publish(channelOf(id), 'done');
  }

  /** Marks what nobody answered, for example because the server stopped while it was waiting. */
  async expire(): Promise<number> {
    const { rowCount } = await this.options.db.query(
      `update device_commands set status = 'expired' where status = 'pending' and expires_at < $1`,
      [this.options.clock()],
    );
    return rowCount;
  }
}
