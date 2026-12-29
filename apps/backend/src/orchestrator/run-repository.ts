import type { ClaimResult, RunState, ToolOutcome } from '@jarvis/agent-sdk';
import type { Evidence } from '@jarvis/ai-engine';
import type {
  Approval,
  ApprovalReason,
  ApprovalStatus,
  AutonomyMode,
  RunStatus,
  Scope,
  ToolActivity,
  ToolRisk,
} from '@jarvis/types';
import { toJson, type Database, type Queryable } from '../database/client';

export type RunKind = 'chat' | 'step' | 'voice';

export interface RunRow {
  id: string;
  user_id: string;
  kind: RunKind;
  agent_id: string;
  mode: AutonomyMode;
  conversation_id: string | null;
  goal_id: string | null;
  goal_step_id: string | null;
  voice_session_id: string | null;
  status: RunStatus;
  state: RunState | null;
  activities: ToolActivity[];
  cancel_requested: boolean;
  error_code: string | null;
  error_message: string | null;
  /** Asked through Siri: whether the phone is still waiting to say the answer. */
  siri: 'waiting' | 'left' | null;
  /** When the last phone has begun to wait. Null when none ever has. */
  siri_at: Date | null;
  created_at: Date;
  finished_at: Date | null;
}

export interface ApprovalRow {
  id: string;
  user_id: string;
  run_id: string;
  goal_id: string | null;
  conversation_id: string | null;
  agent_id: string;
  call_id: string;
  tool: string;
  tool_title: string;
  risk: ToolRisk;
  reason: ApprovalReason;
  summary: string;
  args: Record<string, unknown>;
  grant_scopes: Scope[];
  status: ApprovalStatus;
  note: string | null;
  expires_at: Date;
  decided_at: Date | null;
  created_at: Date;
}

export function toApproval(row: ApprovalRow): Approval {
  return {
    id: row.id,
    runId: row.run_id,
    goalId: row.goal_id,
    conversationId: row.conversation_id,
    agentId: row.agent_id,
    tool: row.tool,
    toolTitle: row.tool_title,
    risk: row.risk,
    reason: row.reason,
    summary: row.summary,
    args: row.args,
    grantScopes: row.grant_scopes,
    status: row.status,
    expiresAt: row.expires_at.toISOString(),
    decidedAt: row.decided_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  };
}

export interface NewRun {
  userId: string;
  kind: RunKind;
  agentId: string;
  mode: AutonomyMode;
  conversationId?: string | null;
  goalId?: string | null;
  goalStepId?: string | null;
  voiceSessionId?: string | null;
  voiceCallId?: string | null;
  state?: RunState | null;
  siri?: RunRow['siri'];
}

/** Storage of agent runs, of what their tools did and of the approvals they wait for. */
export class RunRepository {
  constructor(private readonly db: Database) {}

  /** Returns null when the conversation is already being answered or the voice call is known. */
  async create(run: NewRun, db: Queryable = this.db): Promise<RunRow | null> {
    const { rows } = await db.query<RunRow>(
      `insert into agent_runs (user_id, kind, agent_id, mode, conversation_id, goal_id,
         goal_step_id, voice_session_id, voice_call_id, state, siri, siri_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::text,
         case when $11::text = 'waiting' then now() end) on conflict do nothing returning *`,
      [
        run.userId,
        run.kind,
        run.agentId,
        run.mode,
        run.conversationId ?? null,
        run.goalId ?? null,
        run.goalStepId ?? null,
        run.voiceSessionId ?? null,
        run.voiceCallId ?? null,
        run.state ? toJson(run.state) : null,
        run.siri ?? null,
      ],
    );
    return rows[0] ?? null;
  }

  /**
   * A phone that asked through Siri is not waiting any more: the answer will have to be announced,
   * unless another one has begun to wait since. Null when the run is over, and its answer can still be
   * given.
   */
  async leave({ id, siri_at }: RunRow): Promise<RunStatus | null> {
    const { rows } = await this.db.query<{ status: RunStatus }>(
      `update agent_runs set siri = case when siri_at = $2 then 'left' else siri end
       where id = $1 and status in ('queued', 'running', 'awaiting_approval') returning status`,
      [id, siri_at],
    );
    return rows[0]?.status ?? null;
  }

  /** No phone is still waiting for a server that has just started: what it asked for is announced. */
  async leaveAll(): Promise<void> {
    await this.db.query(
      `update agent_runs set siri = 'left'
       where siri = 'waiting' and status in ('queued', 'running', 'awaiting_approval')`,
    );
  }

  /** The phone has asked again: whatever comes will be heard. */
  async setWaiting(runId: string): Promise<RunRow> {
    const { rows } = await this.db.query<RunRow>(
      `update agent_runs set siri = 'waiting', siri_at = now() where id = $1 returning *`,
      [runId],
    );
    return rows[0] as RunRow;
  }

  /** What JARVIS has done last in a conversation. */
  async last(conversationId: string): Promise<RunRow | null> {
    const { rows } = await this.db.query<RunRow>(
      'select * from agent_runs where conversation_id = $1 order by created_at desc limit 1',
      [conversationId],
    );
    return rows[0] ?? null;
  }

  /** The runs of a conversation asked through Siri. */
  async askedWithSiri(conversationId: string): Promise<Set<string>> {
    const { rows } = await this.db.query<{ id: string }>(
      'select id from agent_runs where conversation_id = $1 and siri is not null',
      [conversationId],
    );
    return new Set(rows.map(({ id }) => id));
  }

  async find(userId: string, runId: string, db: Queryable = this.db): Promise<RunRow | null> {
    const { rows } = await db.query<RunRow>(
      'select * from agent_runs where user_id = $1 and id = $2',
      [userId, runId],
    );
    return rows[0] ?? null;
  }

  async findActive(conversationId: string, db: Queryable = this.db): Promise<RunRow | null> {
    const { rows } = await db.query<RunRow>(
      `select * from agent_runs where conversation_id = $1 and kind = 'chat'
         and status in ('queued', 'running', 'awaiting_approval')`,
      [conversationId],
    );
    return rows[0] ?? null;
  }

  /**
   * Every transaction that touches a goal, its runs and their approvals locks them in this order,
   * so that two of them can wait for each other but never deadlock.
   */
  async lock(tx: Queryable, run: { id: string; goal_id: string | null }): Promise<RunRow | null> {
    if (run.goal_id) await tx.query('select 1 from goals where id = $1 for update', [run.goal_id]);
    const { rows } = await tx.query<RunRow>('select * from agent_runs where id = $1 for update', [
      run.id,
    ]);
    return rows[0] ?? null;
  }

  /** Makes this worker the only one allowed to write to the run. */
  async take(runId: string, executor: string): Promise<RunRow | null> {
    const { rows } = await this.db.query<RunRow>(
      `update agent_runs set executor = $2, status = 'running'
       where id = $1 and status in ('queued', 'running') returning *`,
      [runId, executor],
    );
    return rows[0] ?? null;
  }

  /** Returns false when the run belongs to another worker or is over. */
  async checkpoint(
    db: Queryable,
    runId: string,
    executor: string,
    state: RunState,
    activities: ToolActivity[],
  ): Promise<boolean> {
    const { rowCount } = await db.query(
      `update agent_runs set state = $3, activities = $4
       where id = $1 and executor = $2 and status = 'running'`,
      [runId, executor, toJson(state), toJson(activities)],
    );
    return rowCount > 0;
  }

  /** Ends a run. Returns false when it was not in one of the expected states. */
  async finish(
    db: Queryable,
    runId: string,
    status: 'completed' | 'failed' | 'cancelled',
    options: {
      /** Only the worker that owns the run. Without it, only a run no worker is executing. */
      executor?: string;
      activities?: ToolActivity[];
      error?: { code: string; message: string };
    } = {},
  ): Promise<boolean> {
    const { rowCount } = await db.query(
      `update agent_runs set status = $2, state = null, finished_at = now(),
         activities = coalesce($3, activities), error_code = $4, error_message = $5
       where id = $1 and case when $6::uuid is null then status in ('queued', 'awaiting_approval')
                              else status = 'running' and executor = $6 end`,
      [
        runId,
        status,
        options.activities ? toJson(options.activities) : null,
        options.error?.code ?? null,
        options.error?.message ?? null,
        options.executor ?? null,
      ],
    );
    if (rowCount === 0) return false;
    await db.query(
      `update approvals set status = 'cancelled', decided_at = now()
       where run_id = $1 and status = 'pending'`,
      [runId],
    );
    // Tool outputs only serve to resume a run: afterwards the summaries are enough.
    await db.query('update tool_executions set output = null where run_id = $1', [runId]);
    return true;
  }

  /** Waits for the user. Returns false when the run was cancelled in the meantime or was lost. */
  async pause(
    db: Queryable,
    runId: string,
    executor: string,
    state: RunState,
    activities: ToolActivity[],
  ): Promise<boolean> {
    const { rowCount } = await db.query(
      `update agent_runs set status = 'awaiting_approval', state = $3, activities = $4
       where id = $1 and executor = $2 and status = 'running' and not cancel_requested`,
      [runId, executor, toJson(state), toJson(activities)],
    );
    return rowCount > 0;
  }

  /** Asks the worker to stop. Returns false when no worker is executing the run. */
  async requestCancel(db: Queryable, runId: string): Promise<boolean> {
    const { rowCount } = await db.query(
      `update agent_runs set cancel_requested = true where id = $1 and status = 'running'`,
      [runId],
    );
    return rowCount > 0;
  }

  async claimExecution(input: {
    runId: string;
    callId: string;
    userId: string;
    tool: string;
  }): Promise<ClaimResult> {
    const { rowCount } = await this.db.query(
      `insert into tool_executions (run_id, call_id, user_id, tool, status)
       values ($1, $2, $3, $4, 'started') on conflict do nothing`,
      [input.runId, input.callId, input.userId, input.tool],
    );
    if (rowCount > 0) return { status: 'execute' };
    const { rows } = await this.db.query<{ status: string; output: string | null }>(
      'select status, output from tool_executions where run_id = $1 and call_id = $2',
      [input.runId, input.callId],
    );
    const row = rows[0];
    return !row || row.status === 'started'
      ? { status: 'unknown' }
      : { status: 'finished', outcome: row.status as ToolOutcome, output: row.output ?? '' };
  }

  async recordExecution(input: {
    runId: string;
    callId: string;
    userId: string;
    tool: string;
    outcome: ToolOutcome;
    summary: string;
    output: string;
  }): Promise<void> {
    await this.db.query(
      `insert into tool_executions (run_id, call_id, user_id, tool, status, summary, output, finished_at)
       values ($1, $2, $3, $4, $5, $6, $7, now())
       on conflict (run_id, call_id) do update
         set status = excluded.status, summary = excluded.summary, output = excluded.output,
             finished_at = excluded.finished_at`,
      [
        input.runId,
        input.callId,
        input.userId,
        input.tool,
        input.outcome,
        input.summary,
        input.output,
      ],
    );
  }

  async evidence(runId: string): Promise<Evidence[]> {
    const { rows } = await this.db.query<Evidence>(
      `select tool, status, summary from tool_executions where run_id = $1
       order by created_at, call_id`,
      [runId],
    );
    return rows;
  }

  // Approvals ------------------------------------------------------------------------------------

  /** Stores the requests of a paused run. Those already stored are left as they are. */
  async addApprovals(
    db: Queryable,
    run: RunRow,
    needs: readonly {
      callId: string;
      tool: string;
      toolTitle: string;
      risk: ToolRisk;
      reason: ApprovalReason;
      summary: string;
      args: Record<string, unknown>;
      grantScopes: Scope[];
    }[],
    expiresAt: Date,
  ): Promise<ApprovalRow[]> {
    const created: ApprovalRow[] = [];
    for (const [position, need] of needs.entries()) {
      const { rows } = await db.query<ApprovalRow>(
        `insert into approvals (user_id, run_id, goal_id, conversation_id, agent_id, call_id,
           position, tool, tool_title, risk, reason, summary, args, grant_scopes, expires_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         on conflict (run_id, call_id) do nothing returning *`,
        [
          run.user_id,
          run.id,
          run.goal_id,
          run.conversation_id,
          run.agent_id,
          need.callId,
          position,
          need.tool,
          need.toolTitle,
          need.risk,
          need.reason,
          need.summary,
          toJson(need.args),
          need.grantScopes,
          expiresAt,
        ],
      );
      if (rows[0]) created.push(rows[0]);
    }
    return created;
  }

  async approvalsOf(
    runId: string,
    status: ApprovalStatus | null = null,
    db: Queryable = this.db,
  ): Promise<ApprovalRow[]> {
    const { rows } = await db.query<ApprovalRow>(
      `select * from approvals where run_id = $1 and ($2::text is null or status = $2)
       order by created_at, position`,
      [runId, status],
    );
    return rows;
  }
}
