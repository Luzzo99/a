import { randomInt, randomUUID } from 'node:crypto';
import { AppError, withTimeout, type Clock } from '@jarvis/shared';
import {
  COMPUTER_REQUESTS,
  type Computer,
  type ComputerCommand,
  type ComputerProfile,
  type ComputerReply,
  type ComputerRequestInput,
  type ComputerRequestKind,
  type ComputerRequestOutput,
} from '@jarvis/types';
import type { EventBus } from '../../core/bus';
import type { UserEvents } from '../../core/events';
import { say } from '../../core/language';
import type { KeyValueStore } from '../../core/kv';
import { toJson, type Database } from '../../database/client';
import type { UserRow } from '../../database/users';
import type { NotificationService } from '../../notifications/notification-service';
import type { AuditLog } from '../../security/audit';
import { hashToken, randomToken } from '../../security/crypto';
import type { IntegrationService } from '../integrations/integration-service';

/** Without letters and digits that look alike. */
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const CODE_SECONDS = 600;
const MAX_COMPUTERS = 10;
/** A computer says it is there every 25 seconds. */
const PRESENCE_SECONDS = 65;
const REQUEST_MS = 30_000;

export interface ComputerRow {
  id: string;
  user_id: string;
  name: string;
  profile: ComputerProfile;
  last_seen_at: Date | null;
  created_at: Date;
}

/** What travels between the servers towards the one that holds the channel of a computer. */
type ChannelMessage = ComputerCommand | { type: 'taken'; by: string } | { type: 'removed' };

export const plainCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');
const channelOf = (id: string) => `computer:${id}`;
const presenceOf = (id: string) => `computer-online:${id}`;
const replyOf = (id: string) => `computer-reply:${id}`;
const codeKey = (code: string) => `computer-code:${hashToken(plainCode(code))}`;

export interface ComputerServiceOptions {
  db: Database;
  kv: KeyValueStore;
  bus: EventBus;
  events: UserEvents;
  integrations: IntegrationService;
  notifications: NotificationService;
  audit: AuditLog;
  clock: Clock;
  /** Inside a page there is nothing a computer could call. */
  standalone: boolean;
  requestMs?: number;
}

/**
 * The computers of a person. The program that runs there calls the server and keeps a channel open:
 * the computer never has to accept connections from outside, and does nothing it was not asked.
 */
export class ComputerService {
  constructor(private readonly options: ComputerServiceOptions) {}

  // Linking --------------------------------------------------------------------------------------

  async createCode(userId: string): Promise<{ code: string; expiresAt: string }> {
    const { db, kv, clock, standalone } = this.options;
    if (standalone) {
      throw new AppError(
        'integration_not_configured',
        'Un computer si collega solo a un server JARVIS, non a questa pagina di prova',
      );
    }
    const { rows } = await db.query<{ count: number }>(
      'select count(*) as count from computers where user_id = $1',
      [userId],
    );
    if ((rows[0]?.count ?? 0) >= MAX_COMPUTERS) {
      throw new AppError('conflict', `Puoi collegare al massimo ${MAX_COMPUTERS} computer`);
    }
    const letters = Array.from(
      { length: CODE_LENGTH },
      () => CODE_LETTERS[randomInt(CODE_LETTERS.length)],
    ).join('');
    await kv.set(codeKey(letters), userId, CODE_SECONDS);
    return {
      code: `${letters.slice(0, 4)}-${letters.slice(4)}`,
      expiresAt: new Date(clock().getTime() + CODE_SECONDS * 1000).toISOString(),
    };
  }

  /** The code proves that whoever sits at the computer also holds the phone. */
  async link(
    input: { code: string; name: string; profile: ComputerProfile },
    ip: string,
  ): Promise<{ token: string; computerId: string; owner: string }> {
    const { db, kv, integrations, notifications, audit, events } = this.options;
    const userId = await kv.take(codeKey(input.code));
    const owner = userId
      ? (await db.query<UserRow>('select * from users where id = $1', [userId])).rows[0]
      : undefined;
    if (!owner) {
      throw new AppError(
        'invalid_credentials',
        "Il codice non è valido o è scaduto: creane un altro nell'app, in Impostazioni > Computer",
      );
    }
    const token = `jvc_${randomToken()}`;
    const computer = await db.transaction(async (tx) => {
      const { rows } = await tx.query<ComputerRow>(
        `insert into computers (user_id, name, token_hash, profile)
         values ($1, $2, $3, $4) returning *`,
        [owner.id, input.name, hashToken(token), toJson(input.profile)],
      );
      const row = rows[0] as ComputerRow;
      await audit.record(
        {
          userId: owner.id,
          actor: 'user',
          action: 'computer.linked',
          target: row.name,
          metadata: { platform: input.profile.platform, isolated: input.profile.isolated },
          ip,
        },
        tx,
      );
      await integrations.connectComputer(owner.id, row.name, tx);
      return row;
    });
    // If somebody else had read the code, the owner finds out at once.
    await notifications.notify(owner.id, {
      kind: 'security',
      text: (locale) => ({
        title: say(locale, 'Nuovo computer collegato', 'New computer linked'),
        body: say(
          locale,
          `«${computer.name}» può lavorare per te con JARVIS. Se non sei stato tu, scollegalo in Impostazioni > Computer.`,
          `“${computer.name}” can now work for you with JARVIS. If it was not you, unlink it in Settings > Computers.`,
        ),
      }),
      data: { screen: 'computers' },
      dedupeKey: `computer-linked:${computer.id}`,
    });
    events.publish(owner.id, { type: 'computer.updated' });
    return { token, computerId: computer.id, owner: owner.display_name };
  }

  async authenticate(token: string): Promise<ComputerRow> {
    const { rows } = await this.options.db.query<ComputerRow>(
      'select * from computers where token_hash = $1',
      [hashToken(token)],
    );
    if (!rows[0]) throw new AppError('session_revoked', 'Questo computer non è più collegato');
    return rows[0];
  }

  /** Its access ends with the row, and with it everything that was going on there. */
  async remove(userId: string, id: string, by: 'user' | 'computer' = 'user'): Promise<ComputerRow> {
    const { db, kv, bus, integrations, audit, events } = this.options;
    const computer = await this.get(userId, id);
    await db.transaction(async (tx) => {
      await tx.query('delete from computers where id = $1', [id]);
      const { rowCount } = await tx.query('select 1 from computers where user_id = $1', [userId]);
      if (rowCount === 0) await integrations.disconnect(userId, 'computer', tx);
      await audit.record(
        {
          userId,
          actor: by === 'user' ? 'user' : 'system',
          action: 'computer.unlinked',
          target: computer.name,
        },
        tx,
      );
    });
    await kv.delete(presenceOf(id));
    await bus.publish(channelOf(id), JSON.stringify({ type: 'removed' } satisfies ChannelMessage));
    events.publish(userId, { type: 'computer.updated' });
    return computer;
  }

  async removeAll(userId: string): Promise<void> {
    for (const { id } of await this.rows(userId)) await this.remove(userId, id);
  }

  // Reading ---------------------------------------------------------------------------------------

  private async rows(userId: string): Promise<ComputerRow[]> {
    const { rows } = await this.options.db.query<ComputerRow>(
      'select * from computers where user_id = $1 order by created_at, id',
      [userId],
    );
    return rows;
  }

  async get(userId: string, id: string): Promise<ComputerRow> {
    const { rows } = await this.options.db.query<ComputerRow>(
      'select * from computers where user_id = $1 and id = $2',
      [userId, id],
    );
    if (!rows[0]) throw new AppError('not_found', 'Computer non trovato');
    return rows[0];
  }

  async isOnline(id: string): Promise<boolean> {
    return (await this.options.kv.get(presenceOf(id))) !== null;
  }

  async list(userId: string): Promise<Computer[]> {
    return Promise.all((await this.rows(userId)).map((row) => this.toComputer(row)));
  }

  private async toComputer(row: ComputerRow): Promise<Computer> {
    return {
      id: row.id,
      name: row.name,
      online: await this.isOnline(row.id),
      lastSeenAt: row.last_seen_at?.toISOString() ?? null,
      createdAt: row.created_at.toISOString(),
      profile: row.profile,
    };
  }

  async rename(userId: string, id: string, name: string): Promise<Computer> {
    await this.get(userId, id);
    const { rows } = await this.options.db.query<ComputerRow>(
      'update computers set name = $3 where user_id = $1 and id = $2 returning *',
      [userId, id, name],
    );
    this.options.events.publish(userId, { type: 'computer.updated' });
    return this.toComputer(rows[0] as ComputerRow);
  }

  /** The computer a request is about: the one it names, or the only one that can answer. */
  async choose(userId: string, name?: string | null): Promise<ComputerRow> {
    const all = await this.rows(userId);
    const names = () => all.map((computer) => `«${computer.name}»`).join(', ');
    if (name) {
      const wanted = name.trim().toLowerCase();
      const found =
        all.find((computer) => computer.name.toLowerCase() === wanted) ??
        all.find((computer) => computer.name.toLowerCase().includes(wanted));
      if (!found) {
        throw new AppError('not_found', `Nessun computer si chiama «${name}». Ci sono: ${names()}`);
      }
      return found;
    }
    if (all.length === 0) {
      throw new AppError(
        'integration_not_connected',
        'Nessun computer è collegato: si collega in Impostazioni > Computer',
      );
    }
    const online: ComputerRow[] = [];
    for (const computer of all) if (await this.isOnline(computer.id)) online.push(computer);
    const [first, ...others] = online.length > 0 ? online : all;
    if (others.length > 0) {
      throw new AppError('validation_error', `Indica quale computer usare tra ${names()}`);
    }
    return first as ComputerRow;
  }

  async assertOnline(computer: ComputerRow): Promise<void> {
    if (await this.isOnline(computer.id)) return;
    throw new AppError(
      'integration_error',
      `Il computer «${computer.name}» non risponde: è spento, sospeso o senza rete, oppure il programma JARVIS Computer non è in esecuzione. Non resta niente in attesa: riprova quando è acceso.`,
      { retryable: false },
    );
  }

  // The channel -----------------------------------------------------------------------------------

  /** Sends commands to a computer until it goes away, or until it opens another channel. */
  async follow(
    computer: ComputerRow,
    profile: ComputerProfile,
    send: (command: ComputerCommand) => void,
    signal: AbortSignal,
    opened: () => Promise<void>,
  ): Promise<void> {
    const { bus, kv, events } = this.options;
    const connection = randomUUID();
    const replaced = new AbortController();
    const unsubscribe = await bus.subscribe(channelOf(computer.id), (text) => {
      const message = JSON.parse(text) as ChannelMessage;
      if (message.type === 'removed') replaced.abort();
      else if (message.type !== 'taken') send(message);
      else if (message.by !== connection) replaced.abort();
    });
    const key = presenceOf(computer.id);
    try {
      // In this order the channel that ends finds that the computer is already here.
      await kv.set(key, connection, PRESENCE_SECONDS);
      await this.tell(computer.id, { type: 'taken', by: connection });
      await this.update(computer, profile);
      send({ type: 'ready' });
      await opened();
      events.publish(computer.user_id, { type: 'computer.updated' });
      const ended = AbortSignal.any([signal, replaced.signal]);
      if (!ended.aborted) {
        await new Promise<void>((resolve) => {
          ended.addEventListener('abort', () => resolve(), { once: true });
        });
      }
    } finally {
      unsubscribe();
      if (await kv.release(key, connection)) {
        events.publish(computer.user_id, { type: 'computer.updated' });
      }
    }
  }

  /** False tells the computer that its channel was lost here, and has to be opened again. */
  async confirmPresence(computer: ComputerRow, profile: ComputerProfile): Promise<boolean> {
    const { kv, events } = this.options;
    const connection = await kv.get(presenceOf(computer.id));
    if (connection === null) return false;
    await kv.set(presenceOf(computer.id), connection, PRESENCE_SECONDS);
    if (await this.update(computer, profile)) {
      events.publish(computer.user_id, { type: 'computer.updated' });
    }
    return true;
  }

  private async update(computer: ComputerRow, profile: ComputerProfile): Promise<boolean> {
    const { rows } = await this.options.db.query<{ changed: boolean }>(
      `update computers c set last_seen_at = $2, profile = $3
       from (select id, profile from computers where id = $1 for update) old
       where c.id = old.id returning old.profile <> c.profile as changed`,
      [computer.id, this.options.clock(), toJson(profile)],
    );
    return rows[0]?.changed ?? false;
  }

  async tell(computerId: string, message: ChannelMessage): Promise<void> {
    await this.options.bus.publish(channelOf(computerId), JSON.stringify(message));
  }

  /** Calls back when the computer is unlinked. */
  onRemoved(computerId: string, callback: () => void): Promise<() => void> {
    return this.options.bus.subscribe(channelOf(computerId), (text) => {
      if ((JSON.parse(text) as ChannelMessage).type === 'removed') callback();
    });
  }

  // Quick requests ----------------------------------------------------------------------------------

  /** Asks for something that is done at once, and waits for it. */
  async request<K extends ComputerRequestKind>(
    computer: ComputerRow,
    kind: K,
    input: ComputerRequestInput<K>,
    options: { signal?: AbortSignal; timeoutMs?: number } = {},
  ): Promise<ComputerRequestOutput<K>> {
    const { bus, kv } = this.options;
    const timeoutMs = options.timeoutMs ?? this.options.requestMs ?? REQUEST_MS;
    const { success, data } = COMPUTER_REQUESTS[kind].input.safeParse(input);
    if (!success) throw new AppError('validation_error', 'Indica un percorso valido');
    await this.assertOnline(computer);
    const id = randomUUID();
    let answered: (reply: ComputerReply) => void = () => undefined;
    const answer = new Promise<ComputerReply>((resolve) => {
      answered = resolve;
    });
    const unsubscribe = await bus.subscribe(replyOf(id), (text) =>
      answered(JSON.parse(text) as ComputerReply),
    );
    try {
      await kv.set(replyOf(id), computer.id, Math.ceil(timeoutMs / 1000) + 5);
      await this.tell(computer.id, { type: 'request', id, kind, input: data });
      const reply = await withTimeout(timeoutMs, () => answer, options.signal);
      if (!reply.ok) throw new AppError('integration_error', reply.error, { retryable: false });
      const output = COMPUTER_REQUESTS[kind].output.safeParse(reply.output);
      if (output.success) return output.data as ComputerRequestOutput<K>;
      throw new AppError(
        'integration_error',
        `Il programma sul computer «${computer.name}» ha risposto in un formato inatteso: aggiornalo.`,
        { retryable: false },
      );
    } catch (error) {
      if (error instanceof AppError && error.code === 'timeout') {
        throw new AppError(
          'timeout',
          `Il computer «${computer.name}» non ha risposto in tempo. Se la richiesta cambiava qualcosa, controlla prima di ripeterla.`,
          { retryable: false },
        );
      }
      throw error;
    } finally {
      unsubscribe();
    }
  }

  async reply(computer: ComputerRow, id: string, reply: ComputerReply): Promise<void> {
    const { kv, bus } = this.options;
    if ((await kv.get(replyOf(id))) !== computer.id || !(await kv.take(replyOf(id)))) {
      throw new AppError('not_found', 'Nessuno aspetta più questa risposta');
    }
    await bus.publish(replyOf(id), JSON.stringify(reply));
  }
}
