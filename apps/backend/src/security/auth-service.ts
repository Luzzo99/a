import { AppError, type Clock, type Logger } from '@jarvis/shared';
import {
  DEFAULT_SETTINGS,
  type AuthResponse,
  type DeviceInfo,
  type RegisterRequestSchema,
  type LoginRequestSchema,
  type SecurityOverview,
  type Session,
  type TokenPair,
} from '@jarvis/types';
import type { z } from 'zod';
import type { EventBus } from '../core/bus';
import type { UserEvents } from '../core/events';
import { say } from '../core/language';
import type { Database, Queryable, Transaction } from '../database/client';
import {
  findUserByEmail,
  getSettings,
  insertUser,
  toUser,
  updateSettings,
  type UserRow,
} from '../database/users';
import type { Mailer } from '../notifications/mailer';
import type { NotificationService } from '../notifications/notification-service';
import type { AccessTokens } from './access-tokens';
import type { AuditLog } from './audit';
import { hashToken, randomToken } from './crypto';
import type { PasswordHasher } from './passwords';
import type { RateLimiter } from './rate-limiter';
import type { SecondFactor } from './second-factor';
import { closeSiriCommand } from './siri-commands';

const DAY_MS = 86_400_000;
const RESET_TOKEN_MINUTES = 30;
/** Two pages of the same browser may renew the session together. */
const REUSE_GRACE_MS = 30_000;
const LAST_SEEN_INTERVAL_MS = 5 * 60_000;
/** Any number different from the one of the migrations. */
const SIGN_UP_LOCK = 7_042_026;

const QUARTER_HOUR = 15 * 60;
const HOUR = 60 * 60;

const COMMON_PASSWORDS = new Set([
  '1234567890',
  '0123456789',
  '0987654321',
  'password123',
  'password1234',
  'password12345',
  'passwordpassword',
  'qwertyuiop',
  'qwerty1234',
  'qwerty12345',
  'qwerty123456',
  'abcdefghij',
  'abcd123456',
  'iloveyou123',
  'administrator',
  'juventus1897',
  'forzanapoli',
  'ciaociaociao',
  'jarvisjarvis',
]);

export interface AuthContext {
  user: UserRow;
  sessionId: string;
}

interface Origin {
  ip: string | null;
}

export interface AuthServiceOptions {
  db: Database;
  hasher: PasswordHasher;
  accessTokens: AccessTokens;
  secondFactor: SecondFactor;
  limiter: RateLimiter;
  audit: AuditLog;
  notifications: NotificationService;
  mailer: Mailer;
  bus: EventBus;
  events: UserEvents;
  publicUrl: string;
  /** Null when anyone can sign up. */
  maxAccounts: number | null;
  clock: Clock;
  logger: Logger;
}

export class AuthService {
  constructor(private readonly options: AuthServiceOptions) {}

  async acceptsAccounts(db: Queryable = this.options.db): Promise<boolean> {
    const { maxAccounts } = this.options;
    if (maxAccounts === null) return true;
    const { rows } = await db.query<{ count: string }>('select count(*) as count from users');
    return Number(rows[0]?.count) < maxAccounts;
  }

  async register(
    input: z.output<typeof RegisterRequestSchema>,
    { ip }: Origin,
  ): Promise<AuthResponse> {
    const { db, hasher, limiter, audit, maxAccounts } = this.options;
    await limiter.consume('register', ip ?? 'unknown', { limit: 10, windowSeconds: HOUR });
    assertStrongPassword(input.password, input.email);
    const passwordHash = await hasher.hash(input.password);
    return db.transaction(async (tx) => {
      // Two people who sign up at the same moment must not take the same last place.
      if (maxAccounts !== null) await tx.query(`select pg_advisory_xact_lock(${SIGN_UP_LOCK})`);
      if (!(await this.acceptsAccounts(tx))) {
        throw new AppError('forbidden', 'Questo server non accetta nuovi account');
      }
      const user = await insertUser(tx, { ...input, passwordHash });
      const { address } = input;
      if (address !== undefined) {
        // Who prefers their own name to a title does not expect to be addressed as "Lei" either.
        const personality = { ...DEFAULT_SETTINGS.personality, formal: address !== '', address };
        await updateSettings(tx, user.id, { personality });
      }
      const { tokens, sessionId } = await this.openSession(tx, user.id, input.device, ip);
      await audit.record(
        { userId: user.id, actor: 'user', action: 'auth.register', target: sessionId, ip },
        tx,
      );
      return { user: toUser(user), tokens };
    });
  }

  async login(input: z.output<typeof LoginRequestSchema>, { ip }: Origin): Promise<AuthResponse> {
    const { db, hasher, secondFactor, limiter, audit, notifications } = this.options;
    const origin = ip ?? 'unknown';
    // The strict limit includes the address, so nobody can lock out somebody else's account.
    const attempt = `${input.email}:${origin}`;
    await limiter.consume('login', attempt, { limit: 10, windowSeconds: QUARTER_HOUR });
    await limiter.consume('login-ip', origin, { limit: 100, windowSeconds: QUARTER_HOUR });
    await limiter.consume('login-email', input.email, { limit: 100, windowSeconds: QUARTER_HOUR });

    const user = await findUserByEmail(db, input.email);
    if (!user) {
      await hasher.verifyDecoy(input.password);
      throw wrongCredentials();
    }
    const { valid, outdated } = await hasher.verify(input.password, user.password_hash);
    if (!valid) {
      await audit.record({
        userId: user.id,
        actor: 'user',
        action: 'auth.login',
        outcome: 'failure',
        ip,
      });
      throw wrongCredentials();
    }
    // Before forgetting the attempts: who has only the password must not have as many as they want.
    await secondFactor.check(user, input.code, { ip, device: input.device });
    await limiter.reset('login', attempt);
    const upgraded = outdated ? await hasher.hash(input.password) : null;

    return db.transaction(async (tx) => {
      if (upgraded) {
        await tx.query('update users set password_hash = $2 where id = $1', [user.id, upgraded]);
      }
      const { tokens, sessionId } = await this.openSession(tx, user.id, input.device, ip);
      await audit.record(
        {
          userId: user.id,
          actor: 'user',
          action: 'auth.login',
          target: sessionId,
          metadata: { device: input.device.name, platform: input.device.platform },
          ip,
        },
        tx,
      );
      await notifications.notify(
        user.id,
        {
          kind: 'security',
          text: (locale) => ({
            title: say(locale, 'Nuovo accesso', 'New sign-in'),
            body: say(
              locale,
              `Accesso da ${input.device.name}. Se non sei stato tu, disconnetti il dispositivo e cambia password.`,
              `Sign-in from ${input.device.name}. If it was not you, disconnect the device and change your password.`,
            ),
          }),
          data: { screen: 'sessions' },
          dedupeKey: `login:${sessionId}`,
        },
        tx,
      );
      return { user: toUser(user), tokens };
    });
  }

  /**
   * Exchanges a refresh token for new tokens. One that comes back after a later one has been shown is
   * in the hands of two people: the session closes.
   */
  async refresh(refreshToken: string, { ip }: Origin): Promise<AuthResponse> {
    const { db, limiter, clock, audit, notifications } = this.options;
    await limiter.consume('refresh', ip ?? 'unknown', { limit: 120, windowSeconds: 60 });
    const tokenHash = hashToken(refreshToken);
    const now = clock();

    // Revoking must survive, so the failure is returned and thrown after the transaction.
    const result = await db.transaction(async (tx): Promise<AuthResponse | AppError> => {
      const { rows } = await tx.query<
        UserRow & {
          session_id: string;
          expires_at: Date;
          issued_at: Date;
          used_at: Date | null;
          superseded_at: Date | null;
          followed: boolean;
          revoked_at: Date | null;
          device_name: string;
        }
      >(
        `select u.*, t.session_id, t.expires_at, t.created_at as issued_at, t.used_at,
           t.superseded_at, s.revoked_at, s.device_name, exists (
             select 1 from refresh_tokens later where later.session_id = t.session_id
               and later.created_at > t.created_at and later.used_at is not null
           ) as followed
         from refresh_tokens t
         join sessions s on s.id = t.session_id
         join users u on u.id = s.user_id
         where t.token_hash = $1 for update of t`,
        [tokenHash],
      );
      const row = rows[0];
      if (!row || row.expires_at <= now) {
        return new AppError('unauthenticated', 'La sessione è scaduta: accedi di nuovo');
      }
      if (row.revoked_at) return sessionRevoked();
      const returned = row.used_at && now.getTime() - row.used_at.getTime() > REUSE_GRACE_MS;
      if (row.superseded_at || (returned && row.followed)) {
        await this.closeSessions(tx, row.id, { only: row.session_id });
        await audit.record(
          {
            userId: row.id,
            actor: 'system',
            action: 'auth.refresh_reuse',
            target: row.session_id,
            outcome: 'denied',
            ip,
          },
          tx,
        );
        await notifications.notify(
          row.id,
          {
            kind: 'security',
            text: (locale) => ({
              title: say(locale, 'Sessione chiusa per sicurezza', 'Session closed for safety'),
              body: say(
                locale,
                `Una credenziale di ${row.device_name} è stata usata due volte. Accedi di nuovo da quel dispositivo.`,
                `A credential of ${row.device_name} was used twice. Sign in again on that device.`,
              ),
            }),
            data: { screen: 'sessions' },
            dedupeKey: `reuse:${row.session_id}`,
          },
          tx,
        );
        return sessionRevoked();
      }
      await tx.query(
        'update refresh_tokens set used_at = coalesce(used_at, $2) where token_hash = $1',
        [tokenHash, now],
      );
      // Nobody has ever shown a later token: the answer that carried it got lost, as happens to a
      // phone locked in that moment. If somebody shows it from now on, two people have the session.
      if (returned) {
        await tx.query(
          `update refresh_tokens set superseded_at = $3
           where session_id = $1 and created_at > $2 and superseded_at is null`,
          [row.session_id, row.issued_at, now],
        );
      }
      const tokens = await this.issueTokens(tx, row.id, row.session_id);
      await tx.query('update sessions set last_seen_at = $2, ip = $3 where id = $1', [
        row.session_id,
        now,
        ip,
      ]);
      return { user: toUser(row), tokens };
    });
    if (result instanceof AppError) throw result;
    return result;
  }

  /** Checks the token and the session, so that closing a session takes effect immediately. */
  async authenticate(accessToken: string): Promise<AuthContext> {
    const { db, accessTokens, clock } = this.options;
    const { userId, sessionId } = await accessTokens.verify(accessToken);
    const { rows } = await db.query<
      UserRow & { session_revoked_at: Date | null; session_seen_at: Date }
    >(
      `select u.*, s.revoked_at as session_revoked_at, s.last_seen_at as session_seen_at
       from sessions s join users u on u.id = s.user_id where s.id = $1 and s.user_id = $2`,
      [sessionId, userId],
    );
    const row = rows[0];
    if (!row || row.session_revoked_at) throw sessionRevoked();
    const now = clock();
    if (now.getTime() - row.session_seen_at.getTime() > LAST_SEEN_INTERVAL_MS) {
      await db.query('update sessions set last_seen_at = $2 where id = $1', [sessionId, now]);
    }
    return { user: row, sessionId };
  }

  async listSessions(userId: string, currentSessionId: string): Promise<Session[]> {
    const { rows } = await this.options.db.query<{
      id: string;
      device_name: string;
      platform: Session['platform'];
      app_version: string | null;
      ip: string | null;
      created_at: Date;
      last_seen_at: Date;
    }>(
      `select s.* from sessions s
       where s.user_id = $1 and s.revoked_at is null
         and exists (select 1 from refresh_tokens t where t.session_id = s.id and t.expires_at > $2)
       order by s.last_seen_at desc`,
      [userId, this.options.clock()],
    );
    return rows.map((row) => ({
      id: row.id,
      deviceName: row.device_name,
      platform: row.platform,
      appVersion: row.app_version,
      ip: row.ip,
      createdAt: row.created_at.toISOString(),
      lastSeenAt: row.last_seen_at.toISOString(),
      current: row.id === currentSessionId,
    }));
  }

  /**
   * A shorter limit counts at once also for the devices that have already signed in, each from the
   * last time it was used. A longer one begins the next time.
   */
  async limitSessions(userId: string, days: number, db: Queryable = this.options.db) {
    await db.query(
      `update refresh_tokens t
       set expires_at = least(t.expires_at, t.created_at + make_interval(days => $2))
       from sessions s where s.id = t.session_id and s.user_id = $1`,
      [userId, days],
    );
  }

  /** Passwords and codes that were wrong in the last week. */
  async failedSignIns(userId: string): Promise<number> {
    const { rows } = await this.options.db.query<{ count: number }>(
      `select count(*) as count from audit_log
       where user_id = $1 and created_at > $2::timestamptz - interval '7 days'
         and action in ('auth.login', 'auth.second_factor_failed') and outcome = 'failure'`,
      [userId, this.options.clock()],
    );
    return Number(rows[0]?.count);
  }

  /**
   * The last time that somebody gave the password of now and then not the code. Who comes in a moment
   * later from the same place was looking for the phone, and who has just begun may still be.
   */
  async passwordKnown(userId: string): Promise<SecurityOverview['passwordKnown']> {
    const { rows } = await this.options.db.query<{ created_at: Date; device: string | null }>(
      `select asked.created_at, asked.metadata ->> 'device' as device from audit_log asked
       where asked.user_id = $1 and asked.action = 'auth.second_factor_asked'
         and asked.created_at > $2::timestamptz - interval '30 days'
         and asked.created_at < $2::timestamptz - interval '15 minutes'
         and not exists (
           select 1 from audit_log later where later.user_id = $1 and later.id > asked.id and (
             later.action in ('auth.password_changed', 'auth.password_reset')
             or later.action = 'auth.login' and later.outcome = 'success'
               and later.ip is not distinct from asked.ip
               and later.created_at < asked.created_at + interval '15 minutes'
           )
         )
       order by asked.id desc limit 1`,
      [userId, this.options.clock()],
    );
    const row = rows[0];
    return row ? { at: row.created_at.toISOString(), device: row.device ?? '' } : null;
  }

  async revokeSession(
    userId: string,
    sessionId: string,
    { ip }: Origin,
    actor: 'user' | 'agent' = 'user',
  ): Promise<void> {
    const { db, audit } = this.options;
    await db.transaction(async (tx) => {
      const closed = await this.closeSessions(tx, userId, { only: sessionId });
      if (closed === 0) throw new AppError('not_found', 'Sessione non trovata');
      await audit.record(
        { userId, actor, action: 'auth.session_revoked', target: sessionId, ip },
        tx,
      );
    });
  }

  async revokeOtherSessions(auth: AuthContext, { ip }: Origin): Promise<number> {
    const { db, audit } = this.options;
    return db.transaction(async (tx) => {
      const count = await this.closeSessions(tx, auth.user.id, { except: auth.sessionId });
      await audit.record(
        {
          userId: auth.user.id,
          actor: 'user',
          action: 'auth.other_sessions_revoked',
          metadata: { count },
          ip,
        },
        tx,
      );
      return count;
    });
  }

  async changePassword(
    auth: AuthContext,
    currentPassword: string,
    newPassword: string,
    { ip }: Origin,
  ): Promise<void> {
    const { db, hasher, audit } = this.options;
    await this.confirmPassword(auth.user, currentPassword);
    assertStrongPassword(newPassword, auth.user.email);
    const passwordHash = await hasher.hash(newPassword);
    await db.transaction(async (tx) => {
      await tx.query('update users set password_hash = $2, updated_at = now() where id = $1', [
        auth.user.id,
        passwordHash,
      ]);
      await this.closeSessions(tx, auth.user.id, { except: auth.sessionId });
      await audit.record(
        { userId: auth.user.id, actor: 'user', action: 'auth.password_changed', ip },
        tx,
      );
    });
  }

  /** Asks for the password again before an operation that cannot be undone. */
  async confirmPassword(user: UserRow, password: string): Promise<void> {
    const { limiter, hasher } = this.options;
    await limiter.consume('confirm', user.id, { limit: 10, windowSeconds: QUARTER_HOUR });
    const { valid } = await hasher.verify(password, user.password_hash);
    if (!valid) throw new AppError('invalid_credentials', 'La password non è corretta');
    await limiter.reset('confirm', user.id);
  }

  /** Never reveals whether the address is registered. */
  async requestPasswordReset(email: string, { ip }: Origin): Promise<void> {
    const { db, limiter, mailer, audit, logger } = this.options;
    if (!mailer.available) {
      throw new AppError(
        'integration_not_configured',
        "Il recupero della password non è attivo su questo server: contatta l'amministratore",
      );
    }
    await limiter.consume('forgot-ip', ip ?? 'unknown', { limit: 20, windowSeconds: HOUR });
    await limiter.consume('forgot', email, { limit: 3, windowSeconds: HOUR });
    const user = await findUserByEmail(db, email);
    if (!user) return;

    const { link } = await this.createResetLink(user.id);
    await audit.record({
      userId: user.id,
      actor: 'user',
      action: 'auth.password_reset_requested',
      ip,
    });
    // Sent in the background: waiting for it would reveal that the account exists.
    mailer
      .send({ to: user.email, ...resetEmail(user, link) })
      .catch((error: unknown) => logger.error({ err: error }, 'password reset email not sent'));
  }

  /** The page where a new password can be chosen, once. Whoever has the address can do it. */
  async createResetLink(userId: string): Promise<{ link: string; expiresAt: Date }> {
    const { db, clock, publicUrl } = this.options;
    const token = randomToken();
    const expiresAt = new Date(clock().getTime() + RESET_TOKEN_MINUTES * 60_000);
    await db.query(
      'insert into password_resets (token_hash, user_id, expires_at) values ($1, $2, $3)',
      [hashToken(token), userId, expiresAt],
    );
    // After "#" the token stays in the browser: it never appears in the logs of a server.
    return { link: `${publicUrl}/reset-password#token=${token}`, expiresAt };
  }

  async resetPassword(token: string, password: string, { ip }: Origin): Promise<void> {
    const { db, hasher, limiter, audit, notifications, clock } = this.options;
    await limiter.consume('reset', ip ?? 'unknown', { limit: 20, windowSeconds: HOUR });
    const passwordHash = await hasher.hash(password);
    await db.transaction(async (tx) => {
      const { rows } = await tx.query<{ user_id: string; email: string }>(
        `update password_resets r set used_at = $2 from users u
         where r.token_hash = $1 and r.used_at is null and r.expires_at > $2 and u.id = r.user_id
         returning r.user_id, u.email`,
        [hashToken(token), clock()],
      );
      const row = rows[0];
      if (!row) throw new AppError('unauthenticated', 'Il link è scaduto o è già stato usato');
      assertStrongPassword(password, row.email);
      await tx.query('update users set password_hash = $2, updated_at = now() where id = $1', [
        row.user_id,
        passwordHash,
      ]);
      await tx.query('delete from password_resets where user_id = $1 and used_at is null', [
        row.user_id,
      ]);
      await this.closeSessions(tx, row.user_id);
      await audit.record(
        { userId: row.user_id, actor: 'user', action: 'auth.password_reset', ip },
        tx,
      );
      await notifications.notify(
        row.user_id,
        {
          kind: 'security',
          text: (locale) => ({
            title: say(locale, 'Password reimpostata', 'Password reset'),
            body: say(
              locale,
              'Tutte le sessioni sono state chiuse.',
              'All your sessions have been closed.',
            ),
          }),
          dedupeKey: `reset:${hashToken(token)}`,
        },
        tx,
      );
    });
  }

  private async openSession(db: Queryable, userId: string, device: DeviceInfo, ip: string | null) {
    const now = this.options.clock();
    const { rows } = await db.query<{ id: string }>(
      `insert into sessions (user_id, device_name, platform, app_version, ip, created_at, last_seen_at)
       values ($1, $2, $3, $4, $5, $6, $6) returning id`,
      [userId, device.name, device.platform, device.appVersion ?? null, ip, now],
    );
    const sessionId = (rows[0] as { id: string }).id;
    return { sessionId, tokens: await this.issueTokens(db, userId, sessionId) };
  }

  private async issueTokens(db: Queryable, userId: string, sessionId: string): Promise<TokenPair> {
    const { accessTokens, clock } = this.options;
    const access = await accessTokens.issue(userId, sessionId);
    const refreshToken = randomToken();
    const { sessionDays } = await getSettings(db, userId);
    const refreshExpiresAt = new Date(clock().getTime() + sessionDays * DAY_MS);
    await db.query(
      `insert into refresh_tokens (token_hash, session_id, expires_at, created_at)
       values ($1, $2, $3, $4)`,
      [hashToken(refreshToken), sessionId, refreshExpiresAt, clock()],
    );
    return {
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt.toISOString(),
      refreshToken,
      refreshTokenExpiresAt: refreshExpiresAt.toISOString(),
    };
  }

  /** Calls back when a session is closed, from any instance of the server. */
  onSessionClosed(sessionId: string, callback: () => void): Promise<() => void> {
    return this.options.bus.subscribe(closedChannel(sessionId), callback);
  }

  /** Closes sessions and forgets their push tokens, so a lost phone stops receiving anything. */
  async closeSessions(
    tx: Transaction,
    userId: string,
    filter: { only?: string; except?: string } = {},
  ): Promise<number> {
    const { rows } = await tx.query<{ id: string }>(
      `update sessions set revoked_at = $2
       where user_id = $1 and revoked_at is null
         and ($3::uuid is null or id = $3) and ($4::uuid is null or id <> $4)
       returning id`,
      [userId, this.options.clock(), filter.only ?? null, filter.except ?? null],
    );
    // The shortcut of Siri belongs to the device that has made it. If that has been forgotten in the
    // meantime, it goes with all the others: also when there is no other left to close.
    const madeBy = { sessions: rows.map(({ id }) => id), orForgotten: filter.only === undefined };
    if (await closeSiriCommand(tx, userId, madeBy)) {
      const { audit, events } = this.options;
      await audit.record({ userId, actor: 'system', action: 'security.siri_unlinked' }, tx);
      tx.afterCommit(() => events.publish(userId, { type: 'siri.updated' }));
    }
    if (rows.length > 0) {
      const ids = rows.map((row) => row.id);
      await tx.query('delete from push_devices where session_id = any($1::uuid[])', [ids]);
      await tx.query('delete from refresh_tokens where session_id = any($1::uuid[])', [ids]);
      tx.afterCommit(() => {
        for (const id of ids) {
          this.options.bus.publish(closedChannel(id), '').catch((error: unknown) => {
            this.options.logger.warn({ err: error }, 'closed session not announced');
          });
        }
      });
    }
    return rows.length;
  }
}

const closedChannel = (sessionId: string) => `session:${sessionId}:closed`;

function wrongCredentials(): AppError {
  return new AppError('invalid_credentials', 'Email o password non corretti');
}

function sessionRevoked(): AppError {
  return new AppError('session_revoked', 'Questa sessione è stata chiusa: accedi di nuovo');
}

function assertStrongPassword(password: string, email: string): void {
  const lower = password.toLowerCase();
  const name = email.split('@')[0] ?? '';
  if (
    COMMON_PASSWORDS.has(lower) ||
    new Set(lower).size < 5 ||
    (name.length >= 4 && lower.includes(name))
  ) {
    throw new AppError(
      'validation_error',
      'Password troppo facile da indovinare: evita sequenze, parole comuni e la tua email',
      { details: { field: 'password' } },
    );
  }
}

function resetEmail({ display_name: name, locale }: UserRow, link: string) {
  const hello = say(locale, 'Ciao', 'Hello');
  const invitation = say(
    locale,
    'per scegliere una nuova password apri questo link dal telefono:',
    'to choose a new password open this link on your phone:',
  );
  const limits = say(
    locale,
    `Il link vale ${RESET_TOKEN_MINUTES} minuti. Se non l'hai chiesto tu, ignora questa email.`,
    `The link lasts ${RESET_TOKEN_MINUTES} minutes. If you did not ask for it, ignore this email.`,
  );
  const action = say(locale, 'Reimposta la password', 'Reset the password');
  return {
    subject: say(locale, 'Reimposta la password di JARVIS', 'Reset your JARVIS password'),
    text: `${hello} ${name},\n\n${invitation}\n${link}\n\n${limits}`,
    html: `<p>${hello} ${escapeHtml(name)},</p><p>${invitation}</p><p><a href="${link}">${action}</a></p><p>${limits}</p>`,
  };
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}
