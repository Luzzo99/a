import { canRemember } from '@jarvis/permissions';
import { AppError, type Clock } from '@jarvis/shared';
import type { Approval, ApprovalStatus, Page, PageQuery } from '@jarvis/types';
import type { UserEvents } from '../core/events';
import type { JobQueue } from '../core/jobs';
import type { Database, Transaction } from '../database/client';
import { decodeCursor, toPage } from '../database/pagination';
import type { AuditLog } from '../security/audit';
import type { PermissionService } from '../security/permission-service';
import type { GoalService } from './goal-service';
import { toApproval, type ApprovalRow, type RunRepository } from './run-repository';

export interface ApprovalServiceOptions {
  db: Database;
  runs: RunRepository;
  jobs: JobQueue;
  events: UserEvents;
  audit: AuditLog;
  permissions: PermissionService;
  goals: () => GoalService;
  clock: Clock;
}

/** Records what the user decides and lets the paused run continue. */
export class ApprovalService {
  constructor(private readonly options: ApprovalServiceOptions) {}

  async list(
    userId: string,
    query: PageQuery & { status?: ApprovalStatus },
  ): Promise<Page<Approval>> {
    const cursor = decodeCursor(query.cursor);
    const { rows } = await this.options.db.query<ApprovalRow>(
      `select * from approvals
       where user_id = $1 and ($2::text is null or status = $2)
         and ($3::timestamptz is null or (created_at, id) < ($3, $4::uuid))
       order by created_at desc, id desc limit $5`,
      [userId, query.status ?? null, cursor?.at ?? null, cursor?.id ?? null, query.limit + 1],
    );
    return toPage(rows, query.limit, toApproval, (row) => ({ at: row.created_at, id: row.id }));
  }

  async decide(
    userId: string,
    approvalId: string,
    input: { decision: 'approve' | 'deny'; note?: string; remember: boolean },
    ip: string | null,
  ): Promise<Approval> {
    const { db, audit, permissions, clock } = this.options;
    const now = clock();
    return db.transaction(async (tx) => {
      const current = await this.lock(tx, approvalId, userId);
      if (!current) throw new AppError('not_found', 'Richiesta non trovata');
      if (current.status !== 'pending') {
        throw new AppError(
          current.status === 'expired' ? 'approval_expired' : 'conflict',
          current.status === 'expired'
            ? 'La richiesta è scaduta'
            : 'Hai già risposto a questa richiesta',
        );
      }
      if (current.expires_at <= now) {
        throw new AppError('approval_expired', 'La richiesta è scaduta');
      }

      const approved = input.decision === 'approve';
      const row = await this.resolve(tx, current, approved ? 'approved' : 'denied', input.note);
      if (approved) {
        await permissions.grant(userId, row.grant_scopes, tx);
        if (input.remember && canRemember(row.risk, row.reason)) {
          await permissions.setRule(userId, row.tool, 'always_allow', tx);
        }
      }
      await audit.record(
        {
          userId,
          actor: 'user',
          action: approved ? 'approval.approved' : 'approval.denied',
          target: row.summary,
          outcome: approved ? 'success' : 'denied',
          metadata: { tool: row.tool, grantedScopes: approved ? row.grant_scopes : [] },
          ip,
        },
        tx,
      );
      return toApproval(row);
    });
  }

  /** Nobody answered in time: the run continues knowing that the action was not allowed. */
  async expire(limit = 100): Promise<number> {
    const { db, clock } = this.options;
    const { rows } = await db.query<{ id: string }>(
      `select id from approvals where status = 'pending' and expires_at <= $1
       order by expires_at limit $2`,
      [clock(), limit],
    );
    for (const { id } of rows) {
      await db.transaction(async (tx) => {
        const current = await this.lock(tx, id);
        if (current?.status === 'pending') await this.resolve(tx, current, 'expired');
      });
    }
    return rows.length;
  }

  private async lock(tx: Transaction, id: string, userId?: string): Promise<ApprovalRow | null> {
    const found = await tx.query<{ run_id: string; goal_id: string | null }>(
      'select run_id, goal_id from approvals where id = $1 and ($2::uuid is null or user_id = $2)',
      [id, userId ?? null],
    );
    const approval = found.rows[0];
    if (!approval) return null;
    await this.options.runs.lock(tx, { id: approval.run_id, goal_id: approval.goal_id });
    const { rows } = await tx.query<ApprovalRow>(
      'select * from approvals where id = $1 for update',
      [id],
    );
    return rows[0] ?? null;
  }

  private async resolve(
    tx: Transaction,
    current: ApprovalRow,
    status: 'approved' | 'denied' | 'expired',
    note?: string,
  ): Promise<ApprovalRow> {
    const { jobs, events, clock } = this.options;
    const { rows } = await tx.query<ApprovalRow>(
      `update approvals set status = $2, note = $3, decided_at = $4 where id = $1 returning *`,
      [current.id, status, note ?? null, clock()],
    );
    const row = rows[0] as ApprovalRow;

    // The run continues only when every request it made has an answer.
    const resumed = await tx.query<{ goal_step_id: string | null }>(
      `update agent_runs set status = 'queued'
       where id = $1 and status = 'awaiting_approval'
         and not exists (select 1 from approvals where run_id = $1 and status = 'pending')
       returning goal_step_id`,
      [row.run_id],
    );
    if (resumed.rowCount > 0) {
      const stepId = resumed.rows[0]?.goal_step_id;
      if (stepId) await this.options.goals().stepResumed(tx, stepId);
      await jobs.enqueue(tx, 'run.execute', { runId: row.run_id });
    }
    tx.afterCommit(() =>
      events.publish(row.user_id, {
        type: 'approval.resolved',
        approval: toApproval(row),
        voiceOutput: null,
      }),
    );
    return row;
  }
}
