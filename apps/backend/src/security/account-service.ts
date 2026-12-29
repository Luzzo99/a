import { AppError, type Clock } from '@jarvis/shared';
import type { Database } from '../database/client';
import { getSettings, toUser, type UserRow } from '../database/users';
import type { ActivityService } from '../orchestrator/activity-service';
import type { RunStreams } from '../orchestrator/run-stream';
import type { ComputerService } from '../tools/computers/computer-service';
import type { IntegrationService } from '../tools/integrations/integration-service';
import type { VoiceService } from '../voice/voice-service';
import type { AuditLog } from './audit';
import type { AuthService } from './auth-service';

interface ExportSection {
  /** Also the name of the table, unless `from` says otherwise. */
  name: string;
  columns: string;
  order: string;
  pageSize?: number;
}

/** What belongs to the user, without the technical data that only makes sense inside the server. */
const SECTIONS: ExportSection[] = [
  {
    name: 'sessions',
    columns: 'device_name, platform, app_version, ip, created_at, last_seen_at, revoked_at',
    order: 'created_at, id',
  },
  {
    name: 'projects',
    columns: 'id, name, description, status, created_at',
    order: 'created_at, id',
  },
  {
    name: 'todos',
    columns: 'id, project_id, title, notes, priority, due_at, completed_at, created_at',
    order: 'created_at, id',
  },
  {
    name: 'appointments',
    columns:
      'id, title, notes, location, starts_at, ends_at, all_day, timezone, repeat, repeat_until, skipped, notice_minutes, created_at, updated_at',
    order: 'created_at, id',
  },
  {
    name: 'notes',
    columns: 'id, project_id, content, created_at, updated_at',
    order: 'created_at, id',
  },
  {
    name: 'custom_agents',
    columns: 'id, name, description, instructions, tools, created_at',
    order: 'created_at, id',
  },
  {
    name: 'conversations',
    columns: 'id, project_id, agent_id, title, summary, archived, created_at',
    order: 'created_at, id',
  },
  {
    name: 'messages',
    columns:
      'conversation_id, role, content, attachments, correction, heard, agent_id, source, activities, citations, created_at',
    order: 'seq',
  },
  {
    name: 'searches',
    columns: 'id, conversation_id, query, answer, sources, created_at',
    order: 'created_at, id',
  },
  {
    name: 'images',
    columns:
      "id, conversation_id, name, mime_type, size, width, height, translate(encode(data, 'base64'), E'\\n', '') as data, created_at",
    order: 'created_at, id',
    pageSize: 5,
  },
  {
    name: 'memories',
    columns:
      'id, kind, content, importance, pinned, corrections, project_id, source, created_at, updated_at',
    order: 'created_at, id',
  },
  {
    name: 'goals',
    columns:
      'id, conversation_id, automation_id, objective, input, mode, status, attempt, result, citations, error, created_at, finished_at',
    order: 'created_at, id',
  },
  {
    name: 'goal_steps',
    columns: 'goal_id, position, title, agent_id, instructions, status, output, error, finished_at',
    order: 'goal_id, position',
  },
  {
    name: 'automations',
    columns: 'id, name, trigger, action, enabled, next_run_at, last_run_at, run_count, created_at',
    order: 'created_at, id',
  },
  {
    name: 'automation_runs',
    columns: 'automation_id, scheduled_for, status, input, error, created_at',
    order: 'created_at, id',
  },
  {
    name: 'approvals',
    columns: 'tool, summary, args, status, note, created_at, decided_at',
    order: 'created_at, id',
  },
  {
    name: 'tool_executions',
    columns: 'tool, status, summary, created_at',
    order: 'created_at, run_id, call_id',
  },
  {
    name: 'voice_sessions',
    columns: 'conversation_id, seconds, created_at, ended_at',
    order: 'created_at, id',
  },
  {
    name: 'siri_commands',
    columns: 'tells_all, created_at, proved_at, last_used_at',
    order: 'created_at',
  },
  { name: 'permission_grants', columns: 'scope, granted_at', order: 'scope' },
  { name: 'tool_rules', columns: 'tool, rule', order: 'tool' },
  { name: 'suggestion_dismissals', columns: 'key, created_at', order: 'key' },
  {
    name: 'integrations',
    columns: 'provider, status, account_label, connected_at',
    order: 'provider',
  },
  {
    name: 'computers',
    columns: 'id, name, profile, last_seen_at, created_at',
    order: 'created_at, id',
  },
  {
    name: 'computer_tasks',
    columns:
      'computer_id, conversation_id, title, work, status, output, result, error, undone, created_at, finished_at',
    order: 'created_at, id',
    pageSize: 20,
  },
  {
    name: 'documents',
    columns: 'id, project_id, name, mime_type, size, content, created_at',
    order: 'created_at, id',
    pageSize: 5,
  },
  {
    name: 'transactions',
    columns: 'kind, amount_cents, currency, category, description, occurred_on, created_at',
    order: 'occurred_on, id',
  },
  {
    name: 'notifications',
    columns: 'kind, title, body, read_at, created_at',
    order: 'created_at, id',
  },
  {
    name: 'reports',
    columns: 'kind, reason, note, content, created_at',
    order: 'created_at, id',
  },
  { name: 'usage_daily', columns: 'day, tokens, voice_seconds', order: 'day' },
  {
    name: 'audit_log',
    columns: 'actor, action, target, outcome, metadata, ip, created_at',
    order: 'id',
  },
];

/** Tables with user data left out of the export on purpose, and why. A test checks the list. */
export const NOT_EXPORTED: Record<string, string> = {
  user_settings: 'exported as "settings"',
  password_resets: 'one-time secrets',
  second_factors: 'secrets of the sign-in',
  agent_runs: 'temporary state of the server; the results are in messages and goal_steps',
  document_chunks: 'copies of parts of documents',
  untrusted_items: 'technical marks',
  push_devices: 'device credentials',
  device_commands: 'deleted after one day',
};
export const EXPORTED_TABLES = SECTIONS.map((section) => section.name);

const PAGE_SIZE = 500;
const ACTIVE_RUNS = `select id from agent_runs
  where user_id = $1 and status in ('queued', 'running', 'awaiting_approval')`;

/** Everything the server knows about a person, to read it all or to delete it all. */
export class AccountService {
  constructor(
    private readonly options: {
      db: Database;
      auth: AuthService;
      integrations: IntegrationService;
      voice: VoiceService;
      activities: ActivityService;
      computers: ComputerService;
      streams: RunStreams;
      audit: AuditLog;
      clock: Clock;
    },
  ) {}

  /** A JSON document produced one page at a time, so that its size does not matter. */
  async *export(user: UserRow): AsyncGenerator<string> {
    const { db, clock } = this.options;
    const head = {
      exportedAt: clock().toISOString(),
      profile: toUser(user),
      settings: await getSettings(db, user.id),
    };
    yield JSON.stringify(head, null, 1).replace(/\n\}$/, '');
    for (const section of SECTIONS) {
      yield `,\n "${section.name}": [`;
      const pageSize = section.pageSize ?? PAGE_SIZE;
      for (let offset = 0; ; offset += pageSize) {
        const { rows } = await db.query(
          `select ${section.columns} from ${section.name} where user_id = $1
           order by ${section.order} limit $2 offset $3`,
          [user.id, pageSize, offset],
        );
        const text = rows.map((row) => `\n  ${JSON.stringify(row)}`).join(',');
        yield offset > 0 && text ? `,${text}` : text;
        if (rows.length < pageSize) break;
      }
      yield ']';
    }
    yield '\n}\n';
  }

  /** Without consent nothing more may reach the AI, so what is in progress stops as well. */
  async setAiConsent(user: UserRow, granted: boolean, ip: string | null): Promise<UserRow> {
    const { db, voice, activities, audit, clock } = this.options;
    if (granted === (user.ai_consent_at !== null)) return user;
    const updated = await db.transaction(async (tx) => {
      const { rows } = await tx.query<UserRow>(
        'update users set ai_consent_at = $2, updated_at = now() where id = $1 returning *',
        [user.id, granted ? clock() : null],
      );
      const action = `account.ai_consent_${granted ? 'given' : 'withdrawn'}`;
      await audit.record({ userId: user.id, actor: 'user', action, ip }, tx);
      return rows[0] as UserRow;
    });
    if (!granted) {
      await voice.endAll(user.id);
      await activities.stopAll(user.id);
    }
    return updated;
  }

  /** Deletes the account and, through the foreign keys, everything that refers to it. */
  async delete(user: UserRow, password: string): Promise<void> {
    const { db, auth, integrations, voice, computers, streams, audit } = this.options;
    await auth.confirmPassword(user, password);
    await integrations.revokeAll(user.id);
    await voice.endAll(user.id);
    await computers.removeAll(user.id);
    const { rows: active } = await db.query<{ id: string }>(ACTIVE_RUNS, [user.id]);
    await db.transaction(async (tx) => {
      await auth.closeSessions(tx, user.id);
      const { rowCount } = await tx.query('delete from users where id = $1', [user.id]);
      if (rowCount === 0) throw new AppError('not_found', 'Utente non trovato');
      // Nothing here identifies the person: it only proves that the deletion took place.
      await audit.record({ userId: null, actor: 'user', action: 'account.deleted' }, tx);
    });
    for (const { id } of active) await streams.close(id);
  }
}
