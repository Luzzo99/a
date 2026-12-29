import { AppError, type Clock } from '@jarvis/shared';
import type { DeviceInfo, SecondFactorSetup, SecurityOverview } from '@jarvis/types';
import { say } from '../core/language';
import { qrRows } from '../core/qr';
import type { Database, Queryable } from '../database/client';
import type { UserRow } from '../database/users';
import type { NotificationService } from '../notifications/notification-service';
import type { AuditLog } from './audit';
import { hashToken, type SecretBox } from './crypto';
import { asRecoveryCode, codesLink, newRecoveryCodes, newSecret, stepOf } from './one-time-codes';
import type { RateLimiter } from './rate-limiter';

/** What the app that makes the codes writes above them. */
const ISSUER = 'JARVIS';

/**
 * Six digits can be guessed by who can try for long enough. The limits count for the account and not
 * for the address, because who gets here already knows the password and may have many addresses.
 */
const ATTEMPTS = { limit: 5, windowSeconds: 15 * 60 };
const ATTEMPTS_OF_A_DAY = { limit: 20, windowSeconds: 24 * 60 * 60 };
/** Before, it is somebody who types slowly. */
const ALARM_AT = 3;

interface FactorRow {
  secret: string;
  enabled_at: Date | null;
  recovery_codes: string[];
}

interface Origin {
  ip: string | null;
}

export interface SecondFactorOptions {
  db: Database;
  box: SecretBox;
  limiter: RateLimiter;
  audit: AuditLog;
  notifications: NotificationService;
  /** Nobody else can reach the server inside a page: there a code would protect nothing. */
  standalone: boolean;
  clock: Clock;
}

/** The codes of the user's phone, asked after the password: who has stolen only one stays out. */
export class SecondFactor {
  constructor(private readonly options: SecondFactorOptions) {}

  async stateOf(userId: string): Promise<SecurityOverview['secondFactor']> {
    const row = await this.find(userId);
    return row?.enabled_at
      ? { enabledAt: row.enabled_at.toISOString(), recoveryCodes: row.recovery_codes.length }
      : { enabledAt: null, recoveryCodes: 0 };
  }

  /** A new key. Until a first code has been given nothing changes: it could have been lost on the way. */
  async begin(user: UserRow): Promise<SecondFactorSetup> {
    if (this.options.standalone) {
      throw new AppError('forbidden', 'Qui non serve: in questa pagina non entra nessun altro');
    }
    const secret = newSecret();
    const { rowCount } = await this.options.db.query(
      `insert into second_factors (user_id, secret) values ($1, $2)
       on conflict (user_id) do update set secret = excluded.secret, last_step = 0
         where second_factors.enabled_at is null`,
      [user.id, this.options.box.encrypt(secret, contextOf(user.id))],
    );
    if (rowCount === 0) throw new AppError('conflict', 'Il secondo fattore è già attivo');
    const link = codesLink(secret, user.email, ISSUER);
    return { secret, link, qr: qrRows(link) };
  }

  /** Turns it on, and gives the codes for the day when the phone is not there. */
  async confirm(user: UserRow, code: string, { ip }: Origin): Promise<string[]> {
    const { db, box, audit, notifications, clock } = this.options;
    const row = await this.find(user.id);
    if (!row || row.enabled_at) {
      throw new AppError('conflict', 'Comincia da capo: questa chiave non serve più');
    }
    const step = stepOf(box.decrypt(row.secret, contextOf(user.id)), digitsOf(code), clock());
    if (step === null) throw wrongCode();
    const codes = newRecoveryCodes();
    await db.transaction(async (tx) => {
      const { rowCount } = await tx.query(
        `update second_factors set enabled_at = $2, last_step = $3, recovery_codes = $4
         where user_id = $1 and secret = $5 and enabled_at is null`,
        [user.id, clock(), step, codes.map((each) => hashOf(user.id, each)), row.secret],
      );
      if (rowCount === 0) throw new AppError('conflict', 'Il secondo fattore è già cambiato');
      await audit.record(
        { userId: user.id, actor: 'user', action: 'auth.second_factor_enabled', ip },
        tx,
      );
      await notifications.notify(
        user.id,
        {
          kind: 'security',
          text: (locale) => ({
            title: say(locale, 'Secondo fattore attivo', 'Second factor on'),
            body: say(
              locale,
              'Da ora per accedere serve anche un codice del telefono.',
              'From now on a code of your phone is needed too to sign in.',
            ),
          }),
          data: { screen: 'security' },
          dedupeKey: `second-factor-on:${user.id}:${step}`,
        },
        tx,
      );
    });
    return codes;
  }

  /** The second half of a sign-in, once the password is known to be right. */
  async check(
    user: UserRow,
    code: string | undefined,
    { ip, device }: Origin & { device: DeviceInfo },
  ): Promise<void> {
    const { audit, notifications, clock } = this.options;
    if (!(await this.find(user.id))?.enabled_at) return;
    const refused = {
      userId: user.id,
      actor: 'user',
      metadata: { device: device.name, platform: device.platform },
      ip,
    } as const;
    if (code === undefined) {
      await audit.record({ ...refused, action: 'auth.second_factor_asked', outcome: 'denied' });
      throw new AppError('second_factor_required', 'Scrivi anche il codice del tuo telefono');
    }
    const { accepted, attempts } = await this.accept(user.id, code, ip);
    if (accepted) return;
    await audit.record({ ...refused, action: 'auth.second_factor_failed', outcome: 'failure' });
    if (attempts === ALARM_AT) {
      await notifications.notify(user.id, {
        kind: 'security',
        text: (locale) => ({
          title: say(
            locale,
            "Qualcuno conosce la password dell'account",
            'Somebody knows the password of the account',
          ),
          body: say(
            locale,
            `Da ${device.name} la password era giusta, ma il codice era sbagliato ${ALARM_AT} volte. Se non eri tu, cambiala subito.`,
            `From ${device.name} the password was right, but the code was wrong ${ALARM_AT} times. If it was not you, change it now.`,
          ),
        }),
        data: { screen: 'security' },
        dedupeKey: `wrong-codes:${user.id}:${clock().getTime()}`,
      });
    }
    throw wrongCode();
  }

  async renewRecoveryCodes(user: UserRow, code: string, { ip }: Origin): Promise<string[]> {
    const { db, audit } = this.options;
    await this.demand(user.id, code, ip);
    const codes = newRecoveryCodes();
    await db.query('update second_factors set recovery_codes = $2 where user_id = $1', [
      user.id,
      codes.map((each) => hashOf(user.id, each)),
    ]);
    await audit.record({
      userId: user.id,
      actor: 'user',
      action: 'auth.recovery_codes_renewed',
      ip,
    });
    return codes;
  }

  async remove(user: UserRow, code: string, { ip }: Origin): Promise<void> {
    await this.demand(user.id, code, ip);
    await this.turnOff(user.id, { by: 'user', ip });
  }

  /** Without a code: for who has lost everything, but has the server in their hands. */
  async turnOff(
    userId: string,
    { by = 'system', ip = null }: { by?: 'user' | 'system'; ip?: string | null } = {},
  ): Promise<void> {
    const { db, audit, notifications, clock } = this.options;
    await db.transaction(async (tx) => {
      const { rowCount } = await tx.query(
        'delete from second_factors where user_id = $1 and enabled_at is not null',
        [userId],
      );
      if (rowCount === 0) throw isOff();
      await audit.record({ userId, actor: by, action: 'auth.second_factor_removed', ip }, tx);
      await notifications.notify(
        userId,
        {
          kind: 'security',
          text: (locale) => ({
            title: say(locale, 'Secondo fattore spento', 'Second factor off'),
            body: say(
              locale,
              'Per accedere ora basta la password. Se non sei stato tu, cambiala subito.',
              'The password is now enough to sign in. If it was not you, change it now.',
            ),
          }),
          data: { screen: 'security' },
          dedupeKey: `second-factor-off:${userId}:${clock().getTime()}`,
        },
        tx,
      );
    });
  }

  private async demand(userId: string, code: string, ip: string | null): Promise<void> {
    if (!(await this.find(userId))?.enabled_at) throw isOff();
    if (!(await this.accept(userId, code, ip)).accepted) throw wrongCode();
  }

  /** Each code, whichever kind it is, is good once: also for who has seen it being typed. */
  private async accept(
    userId: string,
    code: string,
    ip: string | null,
  ): Promise<{ accepted: boolean; attempts: number }> {
    const { db, limiter } = this.options;
    const { remaining } = await limiter.consume('second-factor', userId, ATTEMPTS);
    await limiter.consume('second-factor-day', userId, ATTEMPTS_OF_A_DAY);
    const accepted = await db.transaction(async (tx) => {
      const row = await this.find(userId, tx);
      if (!row?.enabled_at) return false;
      return (
        (await this.spendCode(tx, userId, row, code)) || this.spendRecovery(tx, userId, code, ip)
      );
    });
    if (accepted) {
      await limiter.reset('second-factor', userId);
      await limiter.reset('second-factor-day', userId);
    }
    return { accepted, attempts: ATTEMPTS.limit - remaining };
  }

  private async spendCode(
    tx: Queryable,
    userId: string,
    { secret }: FactorRow,
    code: string,
  ): Promise<boolean> {
    const { box, clock } = this.options;
    const step = stepOf(box.decrypt(secret, contextOf(userId)), digitsOf(code), clock());
    if (step === null) return false;
    const { rowCount } = await tx.query(
      'update second_factors set last_step = $2 where user_id = $1 and last_step < $2',
      [userId, step],
    );
    return rowCount === 1;
  }

  private async spendRecovery(
    tx: Queryable,
    userId: string,
    typed: string,
    ip: string | null,
  ): Promise<boolean> {
    const code = asRecoveryCode(typed);
    if (!code) return false;
    const { rowCount } = await tx.query(
      `update second_factors set recovery_codes = array_remove(recovery_codes, $2)
       where user_id = $1 and $2 = any(recovery_codes)`,
      [userId, hashOf(userId, code)],
    );
    if (rowCount !== 1) return false;
    await this.options.audit.record(
      { userId, actor: 'user', action: 'auth.recovery_code_used', ip },
      tx,
    );
    return true;
  }

  private async find(userId: string, db: Queryable = this.options.db): Promise<FactorRow | null> {
    const { rows } = await db.query<FactorRow>(
      'select secret, enabled_at, recovery_codes from second_factors where user_id = $1',
      [userId],
    );
    return rows[0] ?? null;
  }
}

const contextOf = (userId: string) => `second-factor:${userId}`;
const hashOf = (userId: string, code: string) => hashToken(`${userId}:${code}`);
/** The apps show them in two groups. */
const digitsOf = (code: string) => code.replace(/\s/g, '');

const wrongCode = () =>
  new AppError(
    'wrong_code',
    'Il codice non è giusto, oppure è già passato: scrivi quello di adesso',
  );
const isOff = () => new AppError('conflict', 'Il secondo fattore non è attivo');
