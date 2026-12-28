import { timingSafeEqual } from 'node:crypto';
import { AppError, isAppError, truncate, type Clock } from '@jarvis/shared';
import type {
  Automation,
  AutomationAction,
  AutomationCreated,
  AutomationRun,
  AutomationTrigger,
  Briefing,
  CreateAutomationRequest,
  Page,
  PageQuery,
  UpcomingReminder,
  UpdateAutomationRequest,
} from '@jarvis/types';
import { Cron } from 'croner';
import type { JobContext, JobQueue } from '../core/jobs';
import { explain, say } from '../core/language';
import { addDays, dayOf, startOf } from '../core/time';
import {
  buildUpdate,
  toJson,
  type Database,
  type Queryable,
  type Transaction,
} from '../database/client';
import { decodeCursor, toPage } from '../database/pagination';
import { getUser, localeOf, type UserRow } from '../database/users';
import type { NotificationService } from '../notifications/notification-service';
import type { AuditLog } from '../security/audit';
import { hashToken, randomToken } from '../security/crypto';
import { jarvisIsLocked } from '../security/lock';
import { dayToTell } from './briefing';
import type { GoalService } from './goal-service';

const MAX_AUTOMATIONS = 100;
const MIN_INTERVAL_MS = 15 * 60_000;
const MAX_WEBHOOK_CHARS = 20_000;
/** What happens more often than this in one day is told once. */
const MOST_IN_A_DAY = 4;

interface AutomationRow {
  id: string;
  user_id: string;
  name: string;
  trigger: AutomationTrigger;
  action: AutomationAction;
  enabled: boolean;
  webhook_secret_hash: string | null;
  next_run_at: Date | null;
  last_run_at: Date | null;
  run_count: number;
  created_at: Date;
}

interface AutomationRunRow {
  id: string;
  automation_id: string;
  user_id: string;
  scheduled_for: Date;
  status: AutomationRun['status'];
  input: string | null;
  goal_id: string | null;
  error: string | null;
  created_at: Date;
}

function toAutomation(row: AutomationRow): Automation {
  return {
    id: row.id,
    name: row.name,
    trigger: row.trigger,
    action: row.action,
    enabled: row.enabled,
    nextRunAt: row.next_run_at?.toISOString() ?? null,
    lastRunAt: row.last_run_at?.toISOString() ?? null,
    runCount: row.run_count,
    createdAt: row.created_at.toISOString(),
  };
}

function toRun(row: AutomationRunRow): AutomationRun {
  return {
    id: row.id,
    automationId: row.automation_id,
    scheduledFor: row.scheduled_for.toISOString(),
    status: row.status,
    goalId: row.goal_id,
    error: row.error,
    createdAt: row.created_at.toISOString(),
  };
}

const FIVE_FIELDS = /^\S+(?:\s+\S+){4}$/;

function parseCron(expression: string, timezone: string): Cron {
  try {
    // The library takes a single date too, which would not repeat.
    if (FIVE_FIELDS.test(expression)) {
      return new Cron(expression, { mode: '5-part', timezone, paused: true });
    }
  } catch {
    // Same answer as for any other text.
  }
  throw new AppError(
    'validation_error',
    `Orario non valido: "${truncate(expression, 40)}" non è un'espressione cron a cinque campi`,
  );
}

/** Next time a trigger fires after `now`. Null when it never will. */
export function nextOccurrence(trigger: AutomationTrigger, now: Date): Date | null {
  switch (trigger.type) {
    case 'once': {
      const at = new Date(trigger.at);
      return at > now ? at : null;
    }
    case 'cron':
      return parseCron(trigger.expression, trigger.timezone).nextRun(now);
    case 'webhook':
      return null;
  }
}

function occurrences(trigger: AutomationTrigger, now: Date, until: Date, most: number): Date[] {
  if (trigger.type === 'cron') {
    return parseCron(trigger.expression, trigger.timezone)
      .nextRuns(most, now)
      .filter((at) => at <= until);
  }
  const at = nextOccurrence(trigger, now);
  return at && at <= until ? [at] : [];
}

function assertTrigger(trigger: AutomationTrigger, now: Date): void {
  if (trigger.type === 'webhook') return;
  if (nextOccurrence(trigger, now) === null) {
    throw new AppError('validation_error', "L'orario indicato è già passato o non esiste");
  }
  if (trigger.type !== 'cron') return;
  const upcoming = parseCron(trigger.expression, trigger.timezone).nextRuns(24, now);
  for (const [index, date] of upcoming.entries()) {
    const previous = upcoming[index - 1];
    if (previous && date.getTime() - previous.getTime() < MIN_INTERVAL_MS) {
      throw new AppError(
        'validation_error',
        "Un'automazione può ripetersi al massimo ogni 15 minuti",
      );
    }
  }
}

const onlyReminders = () =>
  new AppError('validation_error', 'Qui si possono programmare soltanto promemoria');

export interface AutomationServiceOptions {
  db: Database;
  jobs: JobQueue;
  /** Null where nothing may be asked to the artificial intelligence while nobody is looking. */
  goals: (() => GoalService) | null;
  briefing: (user: UserRow) => Promise<Briefing>;
  notifications: NotificationService;
  audit: AuditLog;
  publicUrl: string;
  clock: Clock;
}

/** Reminders and recurring goals, started by the clock or by another service through a webhook. */
export class AutomationService {
  constructor(private readonly options: AutomationServiceOptions) {}

  async list(userId: string): Promise<Automation[]> {
    const { rows } = await this.options.db.query<AutomationRow>(
      `select * from automations where user_id = $1
       order by enabled desc, next_run_at nulls last, created_at desc`,
      [userId],
    );
    return rows.map(toAutomation);
  }

  /** The next reminders and automations, soonest first. */
  async upcoming(userId: string, limit: number): Promise<Automation[]> {
    const { rows } = await this.options.db.query<AutomationRow>(
      `select * from automations where user_id = $1 and enabled and next_run_at is not null
       order by next_run_at limit $2`,
      [userId, limit],
    );
    return rows.map(toAutomation);
  }

  /** Every time that one of them tells the user something, until a moment. */
  async upcomingReminders(
    { id: userId, locale, timezone }: UserRow,
    until: Date,
    most: number,
  ): Promise<UpcomingReminder[]> {
    const { db, clock } = this.options;
    const { rows } = await db.query<AutomationRow>(
      `select * from automations
       where user_id = $1 and enabled and next_run_at <= $2 and action->>'type' <> 'goal'`,
      [userId, until],
    );
    return rows.flatMap(({ id, name, trigger, action }) =>
      occurrences(trigger, clock(), until, most).map((at) => ({
        kind: action.type === 'briefing' ? ('briefing' as const) : ('reminder' as const),
        id,
        title: name,
        message:
          action.type === 'reminder'
            ? action.message
            : // What the day will hold is not known yet.
              say(locale, 'Tocca per leggere come sarà la giornata', 'Tap to read your day'),
        at: at.toISOString(),
        day: action.type === 'briefing' ? dayToTell(at, timezone) : dayOf(at, timezone),
      })),
    );
  }

  /**
   * When each one starts between two moments, from now on. The summaries of the day are not part of
   * the day.
   */
  async planned(
    user: Pick<UserRow, 'id' | 'timezone'>,
    from: Date,
    to: Date,
  ): Promise<{ automation: Automation; at: Date; often: boolean }[]> {
    const { db, clock } = this.options;
    const { rows } = await db.query<AutomationRow>(
      `select * from automations
       where user_id = $1 and enabled and next_run_at < $2 and action->>'type' <> 'briefing'
       order by next_run_at`,
      [user.id, to],
    );
    // The first moment is part of the time that is asked for.
    const start = new Date(Math.max(from.getTime() - 1, clock().getTime()));
    return rows.flatMap((row) => {
      const automation = toAutomation(row);
      const found: { automation: Automation; at: Date; often: boolean }[] = [];
      let day = '';
      let times = 0;
      let at = nextOccurrence(row.trigger, start);
      while (at && at < to) {
        const date = dayOf(at, user.timezone);
        times = date === day ? times + 1 : 1;
        day = date;
        if (times > MOST_IN_A_DAY) {
          const [first] = found.splice(1 - times);
          if (first) found.push({ ...first, often: true });
          at = new Date(startOf(addDays(date, 1), user.timezone).getTime() - 1);
        } else {
          found.push({ automation, at, often: false });
        }
        at = nextOccurrence(row.trigger, at);
      }
      return found;
    });
  }

  async create(
    userId: string,
    input: CreateAutomationRequest,
    actor: 'user' | 'agent' = 'user',
  ): Promise<AutomationCreated> {
    const { db, audit, clock } = this.options;
    const now = clock();
    this.assertPossible(input);
    assertTrigger(input.trigger, now);
    const secret = input.trigger.type === 'webhook' ? randomToken() : null;
    return db.transaction(async (tx) => {
      await tx.query('select 1 from users where id = $1 for update', [userId]);
      const { rows: counts } = await tx.query<{ count: number }>(
        'select count(*) as count from automations where user_id = $1 and enabled',
        [userId],
      );
      if ((counts[0]?.count ?? 0) >= MAX_AUTOMATIONS) {
        throw new AppError(
          'conflict',
          `Puoi avere al massimo ${MAX_AUTOMATIONS} automazioni attive`,
        );
      }
      const { rows } = await tx.query<AutomationRow>(
        `insert into automations (user_id, name, trigger, action, webhook_secret_hash, next_run_at)
         values ($1, $2, $3, $4, $5, $6) returning *`,
        [
          userId,
          input.name,
          toJson(input.trigger),
          toJson(input.action),
          secret && hashToken(secret),
          nextOccurrence(input.trigger, now),
        ],
      );
      const row = rows[0] as AutomationRow;
      await audit.record(
        {
          userId,
          actor,
          action: 'automation.created',
          target: row.name,
          metadata: { trigger: input.trigger.type, action: input.action.type },
        },
        tx,
      );
      return {
        automation: toAutomation(row),
        webhookUrl: secret && this.webhookUrl(row.id, secret),
      };
    });
  }

  /** Without the goals this server is a page: nobody can write to it either. */
  private assertPossible({ trigger, action }: Partial<CreateAutomationRequest>): void {
    if (this.options.goals || (trigger?.type !== 'webhook' && action?.type !== 'goal')) return;
    throw onlyReminders();
  }

  private webhookUrl(id: string, secret: string): string {
    return `${this.options.publicUrl}/v1/hooks/${id}/${secret}`;
  }

  async update(
    userId: string,
    id: string,
    patch: UpdateAutomationRequest,
    actor: 'user' | 'agent' = 'user',
  ): Promise<AutomationCreated> {
    const { db, audit, clock } = this.options;
    const now = clock();
    this.assertPossible(patch);
    return db.transaction(async (tx) => {
      const current = await this.lock(tx, userId, id);
      const trigger = patch.trigger ?? current.trigger;
      const enabled = patch.enabled ?? current.enabled;
      const rescheduled = patch.trigger !== undefined || (enabled && !current.enabled);
      if (enabled && rescheduled) assertTrigger(trigger, now);

      const secret =
        patch.trigger?.type === 'webhook' && current.trigger.type !== 'webhook'
          ? randomToken()
          : null;
      const update = buildUpdate(
        {
          name: patch.name,
          trigger: patch.trigger && toJson(patch.trigger),
          action: patch.action && toJson(patch.action),
          enabled: patch.enabled,
          webhook_secret_hash: secret
            ? hashToken(secret)
            : trigger.type === 'webhook'
              ? undefined
              : null,
          next_run_at: enabled ? (rescheduled ? nextOccurrence(trigger, now) : undefined) : null,
        },
        2,
      );
      const { rows } = await tx.query<AutomationRow>(
        `update automations set ${update ? `${update.sql}, ` : ''}updated_at = now()
         where id = $1 returning *`,
        [id, ...(update?.params ?? [])],
      );
      const row = rows[0] as AutomationRow;
      await audit.record(
        {
          userId,
          actor,
          action: 'automation.updated',
          target: row.name,
          metadata: { fields: Object.keys(patch) },
        },
        tx,
      );
      return { automation: toAutomation(row), webhookUrl: secret && this.webhookUrl(id, secret) };
    });
  }

  async delete(userId: string, id: string, actor: 'user' | 'agent' = 'user'): Promise<void> {
    const { db, audit } = this.options;
    await db.transaction(async (tx) => {
      const { rows } = await tx.query<{ name: string }>(
        'delete from automations where user_id = $1 and id = $2 returning name',
        [userId, id],
      );
      if (!rows[0]) throw new AppError('not_found', 'Automazione non trovata');
      await audit.record({ userId, actor, action: 'automation.deleted', target: rows[0].name }, tx);
    });
  }

  /** Replaces the address of a webhook, for example after it leaked. */
  async rotateWebhook(userId: string, id: string): Promise<AutomationCreated> {
    const { db, audit } = this.options;
    const secret = randomToken();
    return db.transaction(async (tx) => {
      const current = await this.lock(tx, userId, id);
      if (current.trigger.type !== 'webhook') {
        throw new AppError('conflict', 'Questa automazione non usa un webhook');
      }
      await tx.query('update automations set webhook_secret_hash = $2 where id = $1', [
        id,
        hashToken(secret),
      ]);
      await audit.record(
        { userId, actor: 'user', action: 'automation.webhook_rotated', target: current.name },
        tx,
      );
      return { automation: toAutomation(current), webhookUrl: this.webhookUrl(id, secret) };
    });
  }

  async listRuns(userId: string, id: string, query: PageQuery): Promise<Page<AutomationRun>> {
    const cursor = decodeCursor(query.cursor);
    const { rows } = await this.options.db.query<AutomationRunRow>(
      `select * from automation_runs
       where user_id = $1 and automation_id = $2
         and ($3::timestamptz is null or (created_at, id) < ($3, $4::uuid))
       order by created_at desc, id desc limit $5`,
      [userId, id, cursor?.at ?? null, cursor?.id ?? null, query.limit + 1],
    );
    return toPage(rows, query.limit, toRun, (row) => ({ at: row.created_at, id: row.id }));
  }

  async runNow(userId: string, id: string): Promise<AutomationRun> {
    const { db, clock } = this.options;
    return db.transaction(async (tx) => {
      const automation = await this.lock(tx, userId, id);
      // Later it would only be found among the runs that have failed.
      if (automation.action.type === 'goal' && (await getUser(tx, userId)).locked_at) {
        throw jarvisIsLocked();
      }
      return toRun(await this.start(tx, automation, clock(), null));
    });
  }

  /** Called by another service. Its content is third-party text and is always treated as such. */
  async receiveWebhook(id: string, secret: string, body: string): Promise<void> {
    const { db, clock } = this.options;
    await db.transaction(async (tx) => {
      const { rows } = await tx.query<AutomationRow>(
        'select * from automations where id = $1 for update',
        [id],
      );
      const automation = rows[0];
      const expected = Buffer.from(automation?.webhook_secret_hash ?? '');
      const received = Buffer.from(hashToken(secret));
      const valid = expected.length === received.length && timingSafeEqual(expected, received);
      if (!automation || !valid) throw new AppError('not_found', 'Webhook non trovato');
      if (!automation.enabled) return;
      await this.start(tx, automation, clock(), truncate(body, MAX_WEBHOOK_CHARS) || null);
    });
  }

  /** Starts what is due. Safe to call from several servers at once. */
  async fireDue(limit = 100): Promise<number> {
    const { db, clock } = this.options;
    const now = clock();
    return db.transaction(async (tx) => {
      const { rows } = await tx.query<AutomationRow>(
        `select * from automations where enabled and next_run_at <= $1
         order by next_run_at limit $2 for update skip locked`,
        [now, limit],
      );
      for (const automation of rows) {
        await this.start(tx, automation, automation.next_run_at as Date, null);
        // After a long stop the missed occurrences are not all repeated: one run, then the next.
        const next = nextOccurrence(automation.trigger, now);
        await tx.query('update automations set next_run_at = $2, enabled = $3 where id = $1', [
          automation.id,
          next,
          next !== null,
        ]);
      }
      return rows.length;
    });
  }

  private async start(
    tx: Transaction,
    automation: AutomationRow,
    scheduledFor: Date,
    input: string | null,
  ): Promise<AutomationRunRow> {
    const { rows } = await tx.query<AutomationRunRow>(
      `insert into automation_runs (automation_id, user_id, scheduled_for, input)
       values ($1, $2, $3, $4) returning *`,
      [automation.id, automation.user_id, scheduledFor, input],
    );
    await tx.query(
      'update automations set last_run_at = $2, run_count = run_count + 1 where id = $1',
      [automation.id, this.options.clock()],
    );
    const run = rows[0] as AutomationRunRow;
    await this.options.jobs.enqueue(tx, 'automation.fire', { automationRunId: run.id });
    return run;
  }

  /** Job: does what the automation says. */
  async fire(automationRunId: string, _job: JobContext): Promise<void> {
    const { db, goals, notifications } = this.options;
    const found = await db.query<AutomationRunRow & { name: string; action: AutomationAction }>(
      `select r.*, a.name, a.action from automation_runs r join automations a on a.id = r.automation_id
       where r.id = $1`,
      [automationRunId],
    );
    const run = found.rows[0];
    if (run?.status !== 'running' || run.goal_id) return;
    const { action } = run;

    if (action.type === 'reminder') {
      await db.transaction(async (tx) => {
        await notifications.notify(
          run.user_id,
          {
            kind: 'reminder',
            text: () => ({ title: run.name, body: action.message }),
            data: { screen: 'automations', automationId: run.automation_id },
            dedupeKey: `automation:${run.id}`,
          },
          tx,
        );
        await tx.query(`update automation_runs set status = 'completed' where id = $1`, [run.id]);
      });
      return;
    }

    const user = await getUser(db, run.user_id);
    if (action.type === 'briefing') {
      const { short, date } = await this.options.briefing(user);
      await db.transaction(async (tx) => {
        await notifications.notify(
          user.id,
          {
            kind: 'reminder',
            text: () => ({ title: run.name, body: short }),
            data: { screen: 'agenda', automationId: run.automation_id, day: date },
            dedupeKey: `automation:${run.id}`,
          },
          tx,
        );
        await tx.query(`update automation_runs set status = 'completed' where id = $1`, [run.id]);
      });
      return;
    }

    if (!goals) return this.abandon(automationRunId, onlyReminders());

    try {
      await db.transaction(async (tx) => {
        const goal = await goals().create(
          user,
          { objective: action.objective, automationId: run.automation_id, input: run.input },
          tx,
        );
        await tx.query('update automation_runs set goal_id = $2 where id = $1', [run.id, goal.id]);
      });
    } catch (error) {
      if (!isAppError(error) || error.retryable) throw error;
      await this.abandon(automationRunId, error);
    }
  }

  async abandon(automationRunId: string, error: AppError): Promise<void> {
    const { db, notifications } = this.options;
    await db.transaction(async (tx) => {
      const { rows } = await tx.query<AutomationRunRow & { name: string }>(
        `select r.*, a.name from automation_runs r join automations a on a.id = r.automation_id
         where r.id = $1 and r.status = 'running' and r.goal_id is null for update of r`,
        [automationRunId],
      );
      const run = rows[0];
      if (!run) return;
      const reason = explain(error, await localeOf(tx, run.user_id));
      await tx.query(`update automation_runs set status = 'failed', error = $2 where id = $1`, [
        run.id,
        reason,
      ]);
      // Who has locked JARVIS knows it: hearing it at every occurrence would be noise.
      if (error.code === 'locked') return;
      await notifications.notify(
        run.user_id,
        {
          kind: 'goal',
          text: (locale) => ({
            title: `${say(locale, 'Automazione non riuscita', 'Automation failed')}: ${run.name}`,
            body: reason,
          }),
          data: { screen: 'automations', automationId: run.automation_id },
          dedupeKey: `automation:${run.id}`,
        },
        tx,
      );
    });
  }

  private async lock(tx: Queryable, userId: string, id: string): Promise<AutomationRow> {
    const { rows } = await tx.query<AutomationRow>(
      'select * from automations where user_id = $1 and id = $2 for update',
      [userId, id],
    );
    if (!rows[0]) throw new AppError('not_found', 'Automazione non trovata');
    return rows[0];
  }
}
