import type { ToolRegistry } from '@jarvis/agent-sdk';
import { isAppError } from '@jarvis/shared';
import {
  intentOf,
  type Activity,
  type GoalStatus,
  type Page,
  type PageQuery,
  type ToolActivity,
} from '@jarvis/types';
import type { Database } from '../database/client';
import { decodeCursor, toPage } from '../database/pagination';
import type { AuditLog } from '../security/audit';
import type { ComputerTasks } from '../tools/computers/computer-tasks';
import type { ToolServices } from '../tools/services';
import type { ChatService } from './chat-service';
import type { GoalService } from './goal-service';
import type { RunStreams } from './run-stream';

interface ActivityRow {
  id: string;
  kind: Activity['kind'];
  agent_id: string | null;
  status: string;
  title: string;
  detail: string | null;
  activities: ToolActivity[] | null;
  progress: number | null;
  conversation_id: string | null;
  goal_id: string | null;
  created_at: Date;
  finished_at: Date | null;
}

/** What the parts of JARVIS call their states, in the words of who looks at them all together. */
const STATUSES: Record<string, Activity['status']> = {
  queued: 'working',
  planning: 'working',
  running: 'working',
  awaiting_plan_approval: 'waiting',
  awaiting_approval: 'waiting',
  completed: 'done',
  partial: 'partial',
  failed: 'failed',
  denied: 'denied',
  cancelled: 'stopped',
  stopped: 'stopped',
} satisfies Record<GoalStatus, Activity['status']> & Record<string, Activity['status']>;

const ACTIVE_GOALS = 'select id from goals where user_id = $1 and finished_at is null';
/** Those of the goals end with them. */
const ACTIVE_RUNS = `select id from agent_runs
  where user_id = $1 and goal_id is null and status in ('queued', 'running', 'awaiting_approval')
    and id is distinct from $2::uuid`;

/** An execution has no id of its own: this one, always the same, is a UUID of version 8. */
const EXECUTION_ID = `overlay(overlay(md5(e.run_id::text || e.call_id)
  placing '8' from 13) placing '8' from 17)::uuid`;

/** They leave a task of their own, which says more than the call that started it. */
const TOOLS_WITH_TASKS: ReadonlySet<string> = new Set(['computer_run', 'computer_code']);

/** What JARVIS is doing for a person and what it has done, whichever part of it did the work. */
export class ActivityService {
  /** The tools that change something or look outside: reading one's own data is no news. */
  private readonly tools: string[];

  constructor(
    private readonly options: {
      db: Database;
      registry: ToolRegistry<ToolServices>;
      chat: ChatService;
      goals: GoalService;
      streams: RunStreams;
      computerTasks: ComputerTasks;
      audit: AuditLog;
    },
  ) {
    this.tools = options.registry
      .list()
      .filter((tool) => tool.risk !== 'read_internal' || tool.untrustedOutput)
      .map((tool) => tool.name)
      .filter((name) => !TOOLS_WITH_TASKS.has(name));
  }

  async active(userId: string): Promise<Activity[]> {
    const { rows } = await this.options.db.query<ActivityRow>(
      `select 'answer' as kind, r.id, r.agent_id, r.status, r.activities, null as detail,
         coalesce((select left(m.content, 300) from messages m
                   where m.conversation_id = r.conversation_id and m.role = 'user'
                   order by m.created_at desc, m.id desc limit 1), '') as title,
         null::float8 as progress, r.conversation_id, null::uuid as goal_id,
         r.created_at, null::timestamptz as finished_at
       from agent_runs r
       where r.user_id = $1 and r.kind = 'chat'
         and r.status in ('queued', 'running', 'awaiting_approval')
       union all
       select 'goal', g.id, step.agent_id, g.status, null, step.title, g.objective,
         (select (count(*) filter (where s.status in ('completed', 'failed', 'skipped')))::float8
            / nullif(count(*), 0) from goal_steps s where s.goal_id = g.id),
         g.conversation_id, g.id, g.created_at, null
       from goals g left join lateral (
         select s.agent_id, s.title from goal_steps s
         where s.goal_id = g.id and s.status in ('running', 'awaiting_approval')
         order by s.position limit 1
       ) step on true
       where g.user_id = $1 and g.finished_at is null
       union all
       select 'computer', t.id, t.agent_id, t.status, null, t.step, t.title, null,
         t.conversation_id, null, t.created_at, null
       from computer_tasks t where t.user_id = $1 and t.status in ('queued', 'running')
       order by created_at desc limit 50`,
      [userId],
    );
    return Promise.all(
      rows.map(async (row) => {
        if (row.kind !== 'answer') return toActivity(row);
        // The database knows only the steps that are over, and one can last for minutes.
        const live = await this.options.streams.live(row.id);
        return toActivity({ ...row, activities: live?.activities ?? row.activities });
      }),
    );
  }

  /** The most recent first. */
  async finished(userId: string, query: PageQuery): Promise<Page<Activity>> {
    const cursor = decodeCursor(query.cursor);
    // Each part gives as many as fit in the page, so that a long history costs nothing.
    const some = (id: string, at: string) =>
      `and ($3::timestamptz is null or (${at}, ${id}) < ($3, $4::uuid))
       order by ${at} desc, ${id} desc limit $5`;
    const { rows } = await this.options.db.query<ActivityRow>(
      `select * from (
         (select 'action' as kind, ${EXECUTION_ID} as id, r.agent_id,
            e.status, e.summary as title, null as detail, null::float8 as progress,
            r.conversation_id, r.goal_id, e.created_at, e.finished_at
          from tool_executions e join agent_runs r on r.id = e.run_id
          where e.user_id = $1 and e.finished_at is not null and e.summary <> ''
            and e.tool = any($2) ${some(EXECUTION_ID, 'e.finished_at')})
         union all
         (select 'goal', g.id, null, g.status, g.objective, null,
            case when g.status = 'completed' then 1 else null end,
            g.conversation_id, g.id, g.created_at, g.finished_at
          from goals g where g.user_id = $1 and g.finished_at is not null
            ${some('g.id', 'g.finished_at')})
         union all
         (select 'computer', t.id, t.agent_id, t.status, t.title, null, null,
            t.conversation_id, null, t.created_at, t.finished_at
          from computer_tasks t where t.user_id = $1 and t.finished_at is not null
            ${some('t.id', 't.finished_at')})
       ) everything order by finished_at desc, id desc limit $5`,
      [userId, this.tools, cursor?.at ?? null, cursor?.id ?? null, query.limit + 1],
    );
    return toPage(rows, query.limit, toActivity, (row) => ({
      at: row.finished_at as Date,
      id: row.id,
    }));
  }

  /**
   * Stops everything at once. What was already done stays done. When it is JARVIS that has been told to
   * stop, the answer in which it does so is left out: it still has to say that it has done it.
   */
  async stopAll(
    userId: string,
    { by = 'user', except }: { by?: 'user' | 'agent'; except?: string | undefined } = {},
  ): Promise<number> {
    const { db, goals, chat, computerTasks, audit } = this.options;
    const idsOf = async (sql: string, ...values: unknown[]) =>
      (await db.query<{ id: string }>(sql, [userId, ...values])).rows.map(({ id }) => id);
    let stopped = 0;
    for (const id of await idsOf(ACTIVE_GOALS)) {
      try {
        await goals.cancel(userId, id, by);
        stopped += 1;
      } catch (error) {
        // It has ended by itself just before.
        if (!isAppError(error) || error.code !== 'conflict') throw error;
      }
    }
    for (const id of await idsOf(ACTIVE_RUNS, except ?? null)) {
      await chat.cancel(userId, id);
      stopped += 1;
    }
    stopped += await computerTasks.stopAll(userId, by);
    if (stopped > 0) {
      await audit.record({
        userId,
        actor: by,
        action: 'activity.stopped',
        metadata: { stopped },
      });
    }
    return stopped;
  }
}

function toActivity(row: ActivityRow): Activity {
  const tool = row.activities?.findLast(
    ({ status }) => status === 'running' || status === 'awaiting_approval',
  );
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    detail: tool ? tool.summary || tool.title : row.detail,
    intent: row.activities?.length ? intentOf(row.activities) : null,
    agentId: row.agent_id,
    status: STATUSES[row.status] ?? 'working',
    progress: row.progress,
    conversationId: row.conversation_id,
    goalId: row.goal_id,
    startedAt: row.created_at.toISOString(),
    finishedAt: row.finished_at?.toISOString() ?? null,
  };
}
