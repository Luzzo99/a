import type { Clock, Logger } from '@jarvis/shared';
import type {
  NotificationKind,
  NotificationSettings,
  RegisterPushDeviceRequest,
  ServerCapabilities,
} from '@jarvis/types';
import type { Metrics } from '../core/metrics';
import type { Database } from '../database/client';
import { findUser, getSettings } from '../database/users';
import { hashToken, type SecretBox } from '../security/crypto';
import type { PushSender } from './push';
import { readSubscription } from './web-push';

interface DeviceRow {
  id: string;
  provider: RegisterPushDeviceRequest['provider'];
  environment: 'development' | 'production';
  token: string;
}

export interface PushServiceOptions {
  db: Database;
  box: SecretBox;
  senders: { apns?: PushSender; fcm?: PushSender; web?: PushSender & { publicKey: string } };
  metrics: Metrics;
  clock: Clock;
  logger: Logger;
}

const SETTING_OF: Record<NotificationKind, keyof NotificationSettings | null> = {
  approval: 'approvals',
  goal: 'goals',
  computer: 'goals',
  reminder: 'reminders',
  security: 'security',
  device_command: null,
};

/** Quiet hours never hold back what the user scheduled or what protects the account. */
const IGNORES_QUIET_HOURS: ReadonlySet<NotificationKind> = new Set(['reminder', 'security']);

export function isQuietTime(
  settings: NotificationSettings['quietHours'],
  now: Date,
  timezone: string,
): boolean {
  if (!settings.enabled || settings.start === settings.end) return false;
  const time = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: timezone,
  }).format(now);
  return settings.start < settings.end
    ? time >= settings.start && time < settings.end
    : time >= settings.start || time < settings.end;
}

export class PushService {
  /** What it can reach. */
  readonly platforms: ServerCapabilities['push'];

  constructor(private readonly options: PushServiceOptions) {
    const { apns, fcm, web } = options.senders;
    this.platforms = {
      ios: apns !== undefined,
      android: fcm !== undefined,
      web: web?.publicKey ?? null,
    };
  }

  async register(
    userId: string,
    sessionId: string,
    device: Required<RegisterPushDeviceRequest>,
  ): Promise<void> {
    const { db, box } = this.options;
    if (device.provider === 'web') readSubscription(device.token);
    const tokenHash = hashToken(`${device.provider}:${device.token}`);
    await db.transaction(async (tx) => {
      // One token for each session. A phone that changes account moves to the new one.
      await tx.query('delete from push_devices where session_id = $1 or token_hash = $2', [
        sessionId,
        tokenHash,
      ]);
      await tx.query(
        `insert into push_devices (user_id, session_id, provider, environment, token, token_hash)
         values ($1, $2, $3, $4, $5, $6)`,
        [
          userId,
          sessionId,
          device.provider,
          device.environment,
          box.encrypt(device.token, `push:${userId}`),
          tokenHash,
        ],
      );
    });
  }

  async unregister(sessionId: string): Promise<void> {
    await this.options.db.query('delete from push_devices where session_id = $1', [sessionId]);
  }

  /** Delivers one notification to every phone of its user, unless settings say otherwise. */
  async deliver(notificationId: string): Promise<void> {
    const { db, box, senders, metrics, logger, clock } = this.options;
    const { rows } = await db.query<{
      user_id: string;
      kind: NotificationKind;
      title: string;
      body: string;
      data: Record<string, string>;
    }>('select user_id, kind, title, body, data from notifications where id = $1', [
      notificationId,
    ]);
    const notification = rows[0];
    const user = notification && (await findUser(db, notification.user_id));
    if (!notification || !user) return;

    const { notifications: settings } = await getSettings(db, user.id);
    const setting = SETTING_OF[notification.kind];
    if (setting && settings[setting] === false) return;
    if (
      !IGNORES_QUIET_HOURS.has(notification.kind) &&
      isQuietTime(settings.quietHours, clock(), user.timezone)
    ) {
      return;
    }

    const devices = await db.query<DeviceRow>(
      'select id, provider, environment, token from push_devices where user_id = $1',
      [user.id],
    );
    let failure: unknown;
    for (const device of devices.rows) {
      const sender = senders[device.provider];
      if (!sender) continue;
      try {
        const outcome = await sender.send(
          { token: box.decrypt(device.token, `push:${user.id}`), environment: device.environment },
          {
            id: notificationId,
            title: notification.title,
            body: notification.body,
            data: { ...notification.data, notificationId, kind: notification.kind },
            urgent: notification.kind !== 'goal',
          },
        );
        metrics.pushes.inc({ provider: device.provider, outcome });
        if (outcome === 'unregistered') {
          await db.query('delete from push_devices where id = $1', [device.id]);
        } else if (outcome === 'rejected') {
          logger.warn({ provider: device.provider }, 'push rejected');
        }
      } catch (error) {
        metrics.pushes.inc({ provider: device.provider, outcome: 'error' });
        failure = error;
      }
    }
    // The job is repeated. Phones already reached replace the message instead of showing it twice.
    if (failure) throw failure as Error;
  }

  async close(): Promise<void> {
    await Promise.all(Object.values(this.options.senders).map((sender) => sender.close()));
  }
}
