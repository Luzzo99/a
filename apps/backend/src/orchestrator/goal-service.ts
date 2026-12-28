import {
  createRunState,
  describePersonality,
  formatNow,
  LANGUAGE_NAMES,
  type ToolRegistry,
} from '@jarvis/agent-sdk';
import {
  createPlan,
  nextSteps,
  synthesizeResult,
  verifyStep,
  wrapUntrusted,
  type AgentSummary,
  type ChatModel,
  type Plan,
  type Verification,
} from '@jarvis/ai-engine';
import type { MemoryEngine } from '@jarvis/memory-engine';
import {
  AppError,
  citationsOf,
  mergeCitations,
  plainText,
  truncate,
  type Clock,
  type Logger,
} from '@jarvis/shared';
import {
  FINISHED_GOAL_STATUSES,
  NO_CITATIONS,
  type AutonomyMode,
  type Citations,
  type Goal,
  type GoalDetail,
  type GoalStatus,
  type GoalStep,
  type GoalStepStatus,
  type Locale,
  type Page,
  type PageQuery,
} from '@jarvis/types';
import type { AgentService } from '../agents/agent-service';
import type { UserEvents } from '../core/events';
import type { JobContext, JobQueue } from '../core/jobs';
import { explain, say } from '../core/language';
import { toJson, type Database, type Queryable, type Transaction } from '../database/client';
import { citationsToJson, toMessage, type ConversationRepository } from '../database/conversations';
import { decodeCursor, toPage } from '../database/pagination';
import { getSettings, getUser, localeOf, type UserRow } from '../database/users';
import type { NotificationService } from '../notifications/notification-service';
import type { AuditLog } from '../security/audit';
import { userReference } from '../security/crypto';
import { assertUnlocked } from '../security/lock';
import type { PermissionService } from '../security/permission-service';
import type { UsageService } from '../security/usage-service';
import type { ToolServices } from '../tools/services';
import { describeDoubts } from './doubts';
import type { StepListener } from './run-executor';
import { toApproval, type ApprovalRow, type RunRepository, type RunRow } from './run-repository';
import type { RunStreams } from './run-stream';

const MAX_ACTIVE_GOALS = 5;
const PARALLEL_STEPS = 3;
const MAX_ATTEMPTS = 2;

interface GoalRow {
  id: string;
  user_id: string;
  conversation_id: string | null;
  automation_id: string | null;
  objective: string;
  input: string | null;
  mode: AutonomyMode;
  status: GoalStatus;
  closing: boolean;
  result: string | null;
  citations: Citations | null;
  error: string | null;
  untrusted_sources: string[];
  /** Grows each time the goal is resumed: every time it ends is told apart. */
  attempt: number;
  created_at: Date;
  finished_at: Date | null;
  progress: number | null;
}

interface StepRow {
  id: string;
  user_id: string;
  goal_id: string;
  key: string;
  position: number;
  title: string;
  agent_id: string;
  instructions: string;
  depends_on: string[];
  success_criteria: string;
  status: GoalStepStatus;
  attempts: number;
  output: string | null;
  citations: Citations | null;
  error: string | null;
  verification: Verification | null;
  started_at: Date | null;
  finished_at: Date | null;
}

const GOAL_COLUMNS = `g.*, (
  select (count(*) filter (where s.status in ('completed', 'failed', 'skipped', 'cancelled')))::float8
    / nullif(count(*), 0) from goal_steps s where s.goal_id = g.id
) as progress`;

function toGoal(row: GoalRow): Goal {
  return {
    id: row.id,
    objective: row.objective,
    mode: row.mode,
    status: row.status,
    progress: row.status === 'completed' ? 1 : (row.progress ?? 0),
    result: row.result,
    error: row.error,
    conversationId: row.conversation_id,
    automationId: row.automation_id,
    createdAt: row.created_at.toISOString(),
    finishedAt: row.finished_at?.toISOString() ?? null,
  };
}

function toStep(row: StepRow): GoalStep {
  return {
    id: row.id,
    key: row.key,
    position: row.position,
    title: row.title,
    agentId: row.agent_id,
    dependsOn: row.depends_on,
    successCriteria: row.success_criteria,
    status: row.status,
    attempts: row.attempts,
    output: row.output,
    error: row.error,
    verification: row.verification,
    startedAt: row.started_at?.toISOString() ?? null,
    finishedAt: row.finished_at?.toISOString() ?? null,
  };
}

export interface NewGoal {
  objective: string;
  mode?: AutonomyMode;
  conversationId?: string | null;
  automationId?: string | null;
  /** Third-party text that comes with the objective. */
  input?: string | null;
}

export interface GoalServiceOptions {
  db: Database;
  runs: RunRepository;
  conversations: ConversationRepository;
  agents: AgentService;
  registry: ToolRegistry<ToolServices>;
  permissions: PermissionService;
  memory: MemoryEngine;
  usage: UsageService;
  notifications: NotificationService;
  audit: AuditLog;
  events: UserEvents;
  streams: RunStreams;
  jobs: JobQueue;
  model: ChatModel;
  clock: Clock;
  logger: Logger;
  secret: Uint8Array;
}

/**
 * Carries out goals: plan, assign the steps to the agents, check each result, try again once and
 * put everything together. Each transition is a short transaction on the locked goal followed by a
 * job, so the work survives restarts and two workers never do the same thing.
 */
export class GoalService implements StepListener {
  constructor(private readonly options: GoalServiceOptions) {}

  // Used by the app and by tools ------------------------------------------------------------------

  async create(user: UserRow, input: NewGoal, tx?: Transaction): Promise<Goal> {
    const { db, conversations, jobs, audit } = this.options;
    if (!tx) return db.transaction((own) => this.create(user, input, own));

    await this.assertRoom(tx, user.id);
    if (input.conversationId) await conversations.get(user.id, input.conversationId, tx);
    const mode = input.mode ?? (await getSettings(tx, user.id)).autonomyMode;
    const { rows } = await tx.query<GoalRow>(
      `insert into goals (user_id, conversation_id, automation_id, objective, mode, input, untrusted_sources)
       values ($1, $2, $3, $4, $5, $6, $7) returning *, null::float8 as progress`,
      [
        user.id,
        input.conversationId ?? null,
        input.automationId ?? null,
        input.objective,
        mode,
        input.input ?? null,
        input.input ? ['webhook'] : [],
      ],
    );
    const goal = toGoal(rows[0] as GoalRow);
    await audit.record(
      {
        userId: user.id,
        actor: input.automationId ? 'system' : 'user',
        action: 'goal.created',
        target: goal.id,
        metadata: { mode },
      },
      tx,
    );
    await jobs.enqueue(tx, 'goal.plan', { goalId: goal.id }, { maxAttempts: 3 });
    this.publishAfterCommit(tx, user.id, goal.id);
    return goal;
  }

  async list(
    userId: string,
    query: PageQuery & { active?: boolean; projectId?: string },
  ): Promise<Page<Goal>> {
    const cursor = decodeCursor(query.cursor);
    const { rows } = await this.options.db.query<GoalRow>(
      `select ${GOAL_COLUMNS} from goals g
       where g.user_id = $1 and ($2::boolean is null or (g.finished_at is null) = $2)
         and ($3::timestamptz is null or (g.created_at, g.id) < ($3, $4::uuid))
         and ($6::uuid is null or g.conversation_id in (
           select id from conversations where project_id = $6))
       order by g.created_at desc, g.id desc limit $5`,
      [
        userId,
        query.active ?? null,
        cursor?.at ?? null,
        cursor?.id ?? null,
        query.limit + 1,
        query.projectId ?? null,
      ],
    );
    return toPage(rows, query.limit, toGoal, (row) => ({ at: row.created_at, id: row.id }));
  }

  async get(userId: string, goalId: string): Promise<GoalDetail> {
    const { db } = this.options;
    const { rows } = await db.query<GoalRow>(
      `select ${GOAL_COLUMNS} from goals g where g.user_id = $1 and g.id = $2`,
      [userId, goalId],
    );
    if (!rows[0]) throw new AppError('not_found', 'Obiettivo non trovato');
    const [steps, approvals] = await Promise.all([
      this.steps(db, goalId),
      db.query<ApprovalRow>(
        `select * from approvals where goal_id = $1 and status = 'pending'
         order by created_at, run_id, position`,
        [goalId],
      ),
    ]);
    return {
      ...toGoal(rows[0]),
      citations: rows[0].citations ?? NO_CITATIONS,
      steps: steps.map(toStep),
      approvals: approvals.rows.map(toApproval),
    };
  }

  async decidePlan(userId: string, goalId: string, decision: 'approve' | 'reject'): Promise<void> {
    const { db, jobs, audit } = this.options;
    if (decision === 'reject') {
      await this.cancel(userId, goalId);
      return;
    }
    await db.transaction(async (tx) => {
      const goal = await this.lockOwned(tx, userId, goalId);
      if (goal.status !== 'awaiting_plan_approval') {
        throw new AppError('conflict', 'Il piano non è in attesa di approvazione');
      }
      await tx.query(`update goals set status = 'running' where id = $1`, [goalId]);
      await jobs.enqueue(tx, 'goal.advance', { goalId });
      await audit.record(
        { userId, actor: 'user', action: 'goal.plan_approved', target: goalId },
        tx,
      );
      this.publishAfterCommit(tx, userId, goalId);
    });
  }

  /**
   * Goes on from where a goal has stopped: what was done stays, the rest is tried again. Without a
   * plan it begins from there.
   */
  async resume(userId: string, goalId: string): Promise<void> {
    const { db, jobs, audit } = this.options;
    await db.transaction(async (tx) => {
      const goal = await this.lockOwned(tx, userId, goalId);
      if (!RESUMABLE.has(goal.status)) {
        throw new AppError(
          'conflict',
          goal.status === 'completed'
            ? "L'obiettivo è già completato"
            : "L'obiettivo è già in corso",
        );
      }
      await this.assertRoom(tx, userId);
      const steps = await this.steps(tx, goalId);
      // A plan the user has refused, or has not looked at yet, still has to be approved.
      const waits = goal.mode === 'manual' && steps.every((step) => step.attempts === 0);
      await tx.query(
        `update goal_steps set status = 'pending', attempts = 0, output = null, citations = null,
           error = null, verification = null, started_at = null, finished_at = null
         where goal_id = $1 and status <> 'completed'`,
        [goalId],
      );
      await tx.query(
        `update goals set status = $2, attempt = attempt + 1, result = null, citations = null,
           error = null, finished_at = null where id = $1`,
        [goalId, steps.length === 0 ? 'planning' : waits ? 'awaiting_plan_approval' : 'running'],
      );
      await tx.query(
        `update automation_runs set status = 'running', error = null where goal_id = $1`,
        [goalId],
      );
      if (steps.length === 0) {
        await jobs.enqueue(tx, 'goal.plan', { goalId }, { maxAttempts: 3 });
      } else if (!waits) {
        await jobs.enqueue(tx, 'goal.advance', { goalId });
      }
      await audit.record({ userId, actor: 'user', action: 'goal.resumed', target: goalId }, tx);
      this.publishAfterCommit(tx, userId, goalId);
    });
  }

  async cancel(userId: string, goalId: string, actor: 'user' | 'agent' = 'user'): Promise<void> {
    const { db, runs, streams, audit } = this.options;
    const executing = await db.transaction(async (tx) => {
      const goal = await this.lockOwned(tx, userId, goalId);
      if (FINISHED_GOAL_STATUSES.has(goal.status)) {
        throw new AppError('conflict', "L'obiettivo è già concluso");
      }
      await this.close(tx, goal, { status: 'cancelled', result: null, error: null });
      await tx.query(
        `update goal_steps set status = 'cancelled', finished_at = now()
         where goal_id = $1 and status in ('pending', 'running', 'awaiting_approval')`,
        [goalId],
      );
      const active = await tx.query<{ id: string }>(
        `select id from agent_runs where goal_id = $1
           and status in ('queued', 'running', 'awaiting_approval') for update`,
        [goalId],
      );
      const working: string[] = [];
      for (const { id } of active.rows) {
        if (!(await runs.finish(tx, id, 'cancelled'))) {
          await runs.requestCancel(tx, id);
          working.push(id);
        }
      }
      await audit.record({ userId, actor, action: 'goal.cancelled', target: goalId }, tx);
      return working;
    });
    for (const runId of executing) await streams.requestCancel(runId);
  }

  // Jobs --------------------------------------------------------------------------------------------

  async plan(goalId: string, job: JobContext): Promise<void> {
    const { db, usage, model, clock, jobs, notifications, secret } = this.options;
    const goal = await this.find(goalId);
    if (goal?.status !== 'planning') return;
    const user = await getUser(db, goal.user_id);
    await usage.assertTokens(user);

    const { plan, usage: spent } = await createPlan({
      model,
      objective: goal.objective,
      agents: await this.agentsFor(user.id),
      context: [
        `Data e ora: ${formatNow(clock(), user.timezone, user.locale)}`,
        await this.memories(user.id, goal.objective),
        goal.input
          ? `Dati ricevuti con la richiesta:\n${wrapUntrusted(goal.input, 'webhook')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
      language: LANGUAGE_NAMES[user.locale],
      userRef: userReference(user.id, secret),
      signal: job.signal,
    });

    await usage.recordTokens(user.id, spent);

    await db.transaction(async (tx) => {
      const current = await this.lock(tx, goalId);
      if (current?.status !== 'planning') return;
      await this.insertSteps(tx, current, plan);
      const waits = current.mode === 'manual';
      await tx.query('update goals set status = $2 where id = $1', [
        goalId,
        waits ? 'awaiting_plan_approval' : 'running',
      ]);
      if (waits) {
        await notifications.notify(
          user.id,
          {
            kind: 'approval',
            text: (locale) => ({
              title: say(locale, 'Il piano è pronto', 'The plan is ready'),
              body: `${say(locale, 'Controlla e approva i passi di', 'Check and approve the steps of')}: ${truncate(goal.objective, 120)}`,
            }),
            data: noticeData(current),
            dedupeKey: `plan:${referenceOf(current)}`,
          },
          tx,
        );
      } else {
        await jobs.enqueue(tx, 'goal.advance', { goalId });
      }
      this.publishAfterCommit(tx, user.id, goalId);
    });
  }

  /** Starts the steps that can start and closes the goal when nothing is left to do. */
  async advance(goalId: string): Promise<void> {
    const { db, jobs } = this.options;
    await db.transaction(async (tx) => {
      const goal = await this.lock(tx, goalId);
      if (!goal || goal.closing || !['running', 'awaiting_approval'].includes(goal.status)) return;
      const steps = await this.steps(tx, goalId);

      // Skipping a step can make others impossible too.
      let next = nextSteps(steps.map(toNode));
      while (next.blocked.length > 0) {
        const reason = say(
          await localeOf(tx, goal.user_id),
          'Un passo da cui dipende non è riuscito',
          'A step it depends on has failed',
        );
        for (const { step } of next.blocked) {
          step.status = 'skipped';
          await tx.query(
            `update goal_steps set status = 'skipped', finished_at = now(), error = $2 where id = $1`,
            [step.id, reason],
          );
        }
        next = nextSteps(steps.map(toNode));
      }

      const working = steps.filter((step) => isWorking(step.status)).length;
      const starting = next.ready.slice(0, Math.max(0, PARALLEL_STEPS - working));
      for (const { step } of starting) {
        step.status = 'running';
        await this.startStep(tx, goal, step, steps, null);
      }
      if (steps.some((step) => step.status === 'pending' || isWorking(step.status))) {
        await this.refreshStatus(tx, goalId);
      } else {
        await tx.query(`update goals set closing = true, status = 'running' where id = $1`, [
          goalId,
        ]);
        await jobs.enqueue(tx, 'goal.finish', { goalId }, { maxAttempts: 4 });
      }
      this.publishAfterCommit(tx, goal.user_id, goalId);
    });
  }

  /** Compares what the agent says with what it really did. */
  async verify(stepId: string, runId: string, job: JobContext): Promise<void> {
    const { db, runs, model, usage, secret } = this.options;
    const step = await this.findStep(stepId);
    const goal = step && (await this.find(step.goal_id));
    if (!goal || step.status !== 'running' || step.output === null) return;
    usage.assertConsent(await getUser(db, goal.user_id));
    const { verification, usage: spent } = await verifyStep({
      model,
      objective: goal.objective,
      step: {
        title: step.title,
        instructions: step.instructions,
        successCriteria: step.success_criteria,
      },
      output: step.output,
      evidence: await runs.evidence(runId),
      doubts: describeDoubts(step.citations),
      userRef: userReference(goal.user_id, secret),
      signal: job.signal,
    });
    await usage.recordTokens(goal.user_id, spent);
    await db.transaction((tx) => this.settle(tx, goal.id, step, verification));
  }

  /** The check itself failed for good: the result is kept, saying that nobody checked it. */
  async acceptUnverified(stepId: string): Promise<void> {
    const { db } = this.options;
    const step = await this.findStep(stepId);
    if (!step) return;
    const issue = say(
      await localeOf(db, step.user_id),
      'Controllo automatico non disponibile',
      'Automatic check not available',
    );
    await db.transaction((tx) =>
      this.settle(tx, step.goal_id, step, { passed: true, issues: [issue] }),
    );
  }

  private async settle(
    tx: Transaction,
    goalId: string,
    before: StepRow,
    verification: Verification,
  ): Promise<void> {
    const goal = await this.lock(tx, goalId);
    const step = await this.findStep(before.id, tx);
    // Cancelled, or already handled by a job executed twice.
    if (!goal || step?.status !== 'running' || step.attempts !== before.attempts) return;
    if (!verification.passed && step.attempts < MAX_ATTEMPTS) {
      await tx.query('update goal_steps set verification = $2 where id = $1', [
        step.id,
        toJson(verification),
      ]);
      await this.startStep(tx, goal, step, await this.steps(tx, goalId), verification.issues);
    } else {
      const refusal = say(
        await localeOf(tx, goal.user_id),
        'Il risultato non ha superato il controllo',
        'The result did not pass the check',
      );
      await tx.query(
        `update goal_steps set status = $2, verification = $3, error = $4, finished_at = now()
         where id = $1`,
        [
          step.id,
          verification.passed ? 'completed' : 'failed',
          toJson(verification),
          verification.passed ? null : refusal,
        ],
      );
      await this.options.jobs.enqueue(tx, 'goal.advance', { goalId });
    }
    this.publishAfterCommit(tx, goal.user_id, goalId);
  }

  async finish(goalId: string, job: JobContext): Promise<void> {
    const { db, model, usage, secret } = this.options;
    const goal = await this.find(goalId);
    if (!goal?.closing || FINISHED_GOAL_STATUSES.has(goal.status)) return;
    const user = await getUser(db, goal.user_id);
    const steps = await this.steps(db, goalId);
    const outcome = outcomeOf(steps, user.locale);

    let result: string | null = null;
    if (outcome.status !== 'failed') {
      if (steps.length === 1) {
        result = steps[0]?.output ?? null;
      } else {
        usage.assertConsent(user);
        const { personality } = await getSettings(db, user.id);
        const { display_name: displayName, locale } = user;
        const synthesis = await synthesizeResult({
          model,
          objective: goal.objective,
          steps: steps.map((step) => ({
            title: step.title,
            status: step.status,
            output: step.output,
            error: step.error,
            issues: step.verification?.issues ?? [],
          })),
          language: LANGUAGE_NAMES[locale],
          personality: describePersonality(personality, { displayName, locale }),
          userRef: userReference(user.id, secret),
          signal: job.signal,
        });
        result = synthesis.text;
        await usage.recordTokens(user.id, synthesis.usage);
      }
    }
    await db.transaction(async (tx) => {
      const current = await this.lock(tx, goalId);
      if (current?.closing && !FINISHED_GOAL_STATUSES.has(current.status)) {
        await this.close(tx, current, { ...outcome, result });
      }
    });
  }

  /** A job of this goal was abandoned. Results already obtained are not thrown away. */
  async abandon(goalId: string, error: AppError): Promise<void> {
    await this.options.db.transaction(async (tx) => {
      const goal = await this.lock(tx, goalId);
      if (!goal || FINISHED_GOAL_STATUSES.has(goal.status)) return;
      const steps = await this.steps(tx, goalId);
      const done = steps.filter((step) => step.status === 'completed' && step.output);
      await this.close(tx, goal, {
        status: done.length > 0 ? 'partial' : 'failed',
        result: done.map((step) => `## ${step.title}\n\n${step.output ?? ''}`).join('\n\n') || null,
        error: explain(error, await localeOf(tx, goal.user_id)),
      });
    });
  }

  // Runs of the steps -------------------------------------------------------------------------------

  async stepPaused(tx: Transaction, run: RunRow): Promise<void> {
    await this.markStep(tx, run.goal_step_id as string, 'awaiting_approval');
  }

  async stepResumed(tx: Transaction, stepId: string): Promise<void> {
    await this.markStep(tx, stepId, 'running');
  }

  private async markStep(tx: Transaction, stepId: string, status: GoalStepStatus): Promise<void> {
    const { rows } = await tx.query<{ goal_id: string; user_id: string }>(
      `update goal_steps set status = $2
       where id = $1 and status in ('running', 'awaiting_approval') returning goal_id, user_id`,
      [stepId, status],
    );
    const step = rows[0];
    if (!step) return;
    await this.refreshStatus(tx, step.goal_id);
    this.publishAfterCommit(tx, step.user_id, step.goal_id);
  }

  async stepAnswered(
    tx: Transaction,
    run: RunRow,
    { text, citations, untrustedSources }: Parameters<StepListener['stepAnswered']>[2],
  ): Promise<void> {
    await tx.query(
      `update goal_steps set output = $2, citations = $3 where id = $1 and status = 'running'`,
      [run.goal_step_id, text, citationsToJson(citations)],
    );
    if (untrustedSources.length > 0) {
      await tx.query(
        `update goals set untrusted_sources =
           array(select distinct unnest(untrusted_sources || $2::text[]) limit 30) where id = $1`,
        [run.goal_id, untrustedSources],
      );
    }
    await this.options.jobs.enqueue(
      tx,
      'goal.verify',
      { stepId: run.goal_step_id as string, runId: run.id },
      { maxAttempts: 3 },
    );
  }

  async stepFailed(tx: Transaction, run: RunRow, error: AppError): Promise<void> {
    const { rowCount } = await tx.query(
      `update goal_steps set status = 'failed', error = $2, finished_at = now()
       where id = $1 and status in ('running', 'awaiting_approval')`,
      [run.goal_step_id, explain(error, await localeOf(tx, run.user_id))],
    );
    if (rowCount === 0) return;
    await this.options.jobs.enqueue(tx, 'goal.advance', { goalId: run.goal_id as string });
    this.publishAfterCommit(tx, run.user_id, run.goal_id as string);
  }

  // Internals ---------------------------------------------------------------------------------------

  /** Whether something new may begin. */
  private async assertRoom(tx: Transaction, userId: string): Promise<void> {
    // From here on the requests sent at the same moment wait for one another: the count stays true.
    await assertUnlocked(tx, userId);
    const { rows } = await tx.query<{ count: number }>(
      `select count(*) as count from goals where user_id = $1 and finished_at is null`,
      [userId],
    );
    if ((rows[0]?.count ?? 0) < MAX_ACTIVE_GOALS) return;
    throw new AppError(
      'conflict',
      `Hai già ${MAX_ACTIVE_GOALS} obiettivi in corso: attendi che ne finisca uno o annullalo`,
    );
  }

  private async find(goalId: string, db: Queryable = this.options.db): Promise<GoalRow | null> {
    const { rows } = await db.query<GoalRow>(
      `select ${GOAL_COLUMNS} from goals g where g.id = $1`,
      [goalId],
    );
    return rows[0] ?? null;
  }

  private async lock(tx: Transaction, goalId: string): Promise<GoalRow | null> {
    const { rows } = await tx.query<GoalRow>('select * from goals where id = $1 for update', [
      goalId,
    ]);
    return rows[0] ?? null;
  }

  private async lockOwned(tx: Transaction, userId: string, goalId: string): Promise<GoalRow> {
    const goal = await this.lock(tx, goalId);
    if (goal?.user_id !== userId) throw new AppError('not_found', 'Obiettivo non trovato');
    return goal;
  }

  private async steps(db: Queryable, goalId: string): Promise<StepRow[]> {
    const { rows } = await db.query<StepRow>(
      'select * from goal_steps where goal_id = $1 order by position',
      [goalId],
    );
    return rows;
  }

  private async findStep(stepId: string, db: Queryable = this.options.db): Promise<StepRow | null> {
    const { rows } = await db.query<StepRow>('select * from goal_steps where id = $1', [stepId]);
    return rows[0] ?? null;
  }

  private async insertSteps(tx: Transaction, goal: GoalRow, plan: Plan): Promise<void> {
    for (const [position, step] of plan.steps.entries()) {
      await tx.query(
        `insert into goal_steps (goal_id, user_id, key, position, title, agent_id, instructions,
           depends_on, success_criteria)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          goal.id,
          goal.user_id,
          step.key,
          position,
          step.title,
          step.agentId,
          step.instructions,
          step.dependsOn,
          step.successCriteria,
        ],
      );
    }
  }

  private async startStep(
    tx: Transaction,
    goal: GoalRow,
    step: StepRow,
    steps: readonly StepRow[],
    issues: string[] | null,
  ): Promise<void> {
    const { runs, jobs } = this.options;
    await tx.query(
      `update goal_steps set status = 'running', attempts = attempts + 1, output = null,
         citations = null, started_at = coalesce(started_at, now()) where id = $1`,
      [step.id],
    );
    const run = await runs.create(
      {
        userId: goal.user_id,
        kind: 'step',
        agentId: step.agent_id,
        mode: goal.mode,
        conversationId: goal.conversation_id,
        goalId: goal.id,
        goalStepId: step.id,
        state: createRunState([{ role: 'user', content: stepPrompt(goal, step, steps, issues) }], {
          untrustedSources: goal.untrusted_sources,
          citations: citationsIn([...dependenciesOf(step, steps), ...(issues ? [step] : [])]),
        }),
      },
      tx,
    );
    await jobs.enqueue(tx, 'run.execute', { runId: (run as RunRow).id }, { maxAttempts: 4 });
  }

  private async refreshStatus(tx: Transaction, goalId: string): Promise<void> {
    await tx.query(
      `update goals set status = case when exists (
           select 1 from goal_steps where goal_id = $1 and status = 'awaiting_approval'
         ) then 'awaiting_approval' else 'running' end
       where id = $1 and status in ('running', 'awaiting_approval')`,
      [goalId],
    );
  }

  /** Writes the final state everywhere it is expected: goal, conversation, automation, phone. */
  private async close(
    tx: Transaction,
    goal: GoalRow,
    outcome: { status: Outcome | 'cancelled'; result: string | null; error: string | null },
  ): Promise<void> {
    const { conversations, notifications, events } = this.options;
    const { status, result, error } = outcome;
    const locale = await localeOf(tx, goal.user_id);
    const citations = result ? await this.citations(tx, goal, result) : null;
    await tx.query(
      `update goals set status = $2, result = $3, error = $4, citations = $5, closing = false,
         finished_at = now() where id = $1`,
      [goal.id, status, result, error, citationsToJson(citations)],
    );
    await tx.query(
      `update automation_runs set status = $2, error = $3 where goal_id = $1 and status = 'running'`,
      [
        goal.id,
        status === 'completed' || status === 'partial' ? 'completed' : 'failed',
        status === 'cancelled' ? say(locale, 'Obiettivo annullato', 'Goal cancelled') : error,
      ],
    );
    this.publishAfterCommit(tx, goal.user_id, goal.id);
    if (status === 'cancelled') return;

    const apology = say(
      locale,
      "Non sono riuscito a completare l'obiettivo.",
      'I could not complete the goal.',
    );
    const text = result ?? `${apology} ${error ?? ''}`.trim();
    if (goal.conversation_id) {
      const message = await conversations.addMessage(
        {
          conversationId: goal.conversation_id,
          userId: goal.user_id,
          role: 'assistant',
          content: text,
          agentId: 'personal',
          source: 'automation',
          citations,
          untrustedSources: goal.untrusted_sources,
          externalId: `goal:${referenceOf(goal)}`,
        },
        tx,
      );
      if (message) {
        tx.afterCommit(() =>
          events.publish(goal.user_id, { type: 'message.created', message: toMessage(message) }),
        );
      }
    }
    await notifications.notify(
      goal.user_id,
      {
        kind: 'goal',
        text: () => ({
          title: OUTCOMES[status][locale],
          body: truncate(plainText(text.slice(0, 2_000)), 180),
        }),
        data: noticeData(goal),
        dedupeKey: `goal:${referenceOf(goal)}`,
      },
      tx,
    );
  }

  /** The result is written from what the steps have found. */
  private async citations(tx: Transaction, goal: GoalRow, result: string): Promise<Citations> {
    const steps = await this.steps(tx, goal.id);
    const seen = [goal.objective, goal.input, ...steps.map((step) => step.output)];
    return citationsOf(
      result,
      seen.filter((text) => text !== null),
      citationsIn(steps),
    );
  }

  private publishAfterCommit(tx: Transaction, userId: string, goalId: string): void {
    tx.afterCommit(() => {
      this.find(goalId)
        .then((goal) => {
          if (goal)
            this.options.events.publish(userId, { type: 'goal.updated', goal: toGoal(goal) });
        })
        .catch((error: unknown) => {
          this.options.logger.warn({ err: error, goalId }, 'goal update not published');
        });
    });
  }

  /** The planner sees only the agents and the tools that would work for this user now. */
  private async agentsFor(userId: string): Promise<AgentSummary[]> {
    const { agents, permissions, registry } = this.options;
    const [all, access] = await Promise.all([agents.list(userId), permissions.snapshot(userId)]);
    return all
      .filter((agent) => !agent.provider || access.providers.has(agent.provider))
      .map(({ id, name, description, tools }) => ({
        id,
        name,
        description: description.it,
        tools: permissions.usable(registry.select(tools), access).map((tool) => tool.name),
      }));
  }

  private async memories(userId: string, objective: string): Promise<string> {
    const { db, memory, logger } = this.options;
    try {
      if (!(await getSettings(db, userId)).memoryEnabled) return '';
      const { memories, lessons } = await memory.contextFor(userId, objective);
      return [
        lessons && `Come l'utente vuole che si lavori:\n${lessons}`,
        memories && `Cosa sappiamo dell'utente:\n${memories}`,
      ]
        .filter(Boolean)
        .join('\n\n');
    } catch (error) {
      logger.warn({ err: error, userId }, 'memories not available');
      return '';
    }
  }
}

const RESUMABLE: ReadonlySet<GoalStatus> = new Set(['partial', 'failed', 'cancelled']);

/** Tells one end of a goal from the next. */
const referenceOf = ({ id, attempt }: GoalRow): string => (attempt === 1 ? id : `${id}:${attempt}`);

/** What a notification about a goal opens, and the chat that shows it too. */
const noticeData = (goal: GoalRow): Record<string, string> => ({
  screen: 'goal',
  goalId: goal.id,
  ...(goal.conversation_id ? { conversationId: goal.conversation_id } : {}),
});

const isWorking = (status: GoalStepStatus) =>
  status === 'running' || status === 'awaiting_approval';

function toNode(step: StepRow) {
  return { key: step.key, dependsOn: step.depends_on, status: step.status, step };
}

type Outcome = 'completed' | 'partial' | 'failed';
const OUTCOMES: Record<Outcome, Record<Locale, string>> = {
  completed: { it: 'Obiettivo completato', en: 'Goal completed' },
  partial: { it: 'Obiettivo completato in parte', en: 'Goal partly completed' },
  failed: { it: 'Obiettivo non riuscito', en: 'Goal not completed' },
};

function outcomeOf(
  steps: readonly StepRow[],
  locale: Locale,
): { status: Outcome; error: string | null } {
  const failed = steps.filter((step) => step.status !== 'completed');
  if (failed.length === 0) return { status: 'completed', error: null };
  const error = failed
    .filter((step) => step.status === 'failed')
    .map((step) => {
      const issues = step.verification?.issues.join('; ');
      const reason = step.error ?? say(locale, 'non riuscito', 'failed');
      return `${step.title}: ${reason}${issues ? ` (${issues})` : ''}`;
    })
    .join('. ');
  return { status: failed.length === steps.length ? 'failed' : 'partial', error };
}

const dependenciesOf = (step: StepRow, steps: readonly StepRow[]) =>
  steps.filter((other) => step.depends_on.includes(other.key));

const citationsIn = (steps: readonly StepRow[]) =>
  mergeCitations(...steps.flatMap((step) => step.citations ?? []));

function stepPrompt(
  goal: GoalRow,
  step: StepRow,
  steps: readonly StepRow[],
  issues: string[] | null,
): string {
  // Once third-party text has entered the goal, the results of the steps may repeat it.
  const quote = (text: string, source: string) =>
    goal.untrusted_sources.length > 0 ? wrapUntrusted(text, source) : text;
  const sections = [
    `Obiettivo generale: ${goal.objective}`,
    `Il tuo compito: ${step.title}\n${step.instructions}`,
    `Criteri di successo: ${step.success_criteria}`,
  ];
  if (goal.input) {
    sections.push(`Dati ricevuti con la richiesta:\n${wrapUntrusted(goal.input, 'webhook')}`);
  }
  const dependencies = dependenciesOf(step, steps);
  if (dependencies.length > 0) {
    sections.push(
      `Risultati dei passi precedenti:\n\n${dependencies
        .map((other) => `## ${other.title}\n${quote(other.output ?? '', `passo ${other.key}`)}`)
        .join('\n\n')}`,
    );
  }
  if (issues) {
    sections.push(`Un tuo tentativo precedente non ha superato il controllo.
Problemi trovati:
${issues.map((issue) => `- ${issue}`).join('\n')}
Risultato precedente:
${quote(truncate(step.output ?? '', 12_000), 'tentativo precedente')}

Correggi i problemi e restituisci il risultato completo. Non ripetere azioni già riuscite.`);
  }
  return sections.join('\n\n');
}
