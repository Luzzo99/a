import { randomUUID } from 'node:crypto';
import {
  createRunState,
  resolvePendingCalls,
  runAgent,
  type ApprovalNeed,
  type CallDecision,
  type RunnerHooks,
  type RunState,
  type ToolRegistry,
} from '@jarvis/agent-sdk';
import { ZERO_USAGE, type ChatModel, type ModelMessage, type Usage } from '@jarvis/ai-engine';
import {
  AppError,
  estimateTokens,
  extractUrls,
  isAppError,
  toAppError,
  type Clock,
  type Logger,
} from '@jarvis/shared';
import type { Approval, ToolActivity, VoiceToolCallResponse } from '@jarvis/types';
import type { UserEvents } from '../core/events';
import type { JobContext, JobQueue } from '../core/jobs';
import { say } from '../core/language';
import type { Metrics } from '../core/metrics';
import { toJson, type Database, type Transaction } from '../database/client';
import { toMessage, type ConversationRepository, type MessageRow } from '../database/conversations';
import { getSettings, getUser, type UserRow } from '../database/users';
import type { NotificationService } from '../notifications/notification-service';
import type { AuditLog } from '../security/audit';
import { userReference } from '../security/crypto';
import type { PermissionService } from '../security/permission-service';
import type { UsageService } from '../security/usage-service';
import type { ToolServices } from '../tools/services';
import { toolTitle, type PreparedAgent, type RunContextBuilder } from './run-context';
import { toApproval, type ApprovalRow, type RunRepository, type RunRow } from './run-repository';
import type { RunPublisher, RunStreams } from './run-stream';

const APPROVAL_HOURS = 24;
const VOICE_APPROVAL_MINUTES = 5;
const HISTORY_MESSAGES = 120;
const HISTORY_TOKENS = 24_000;
export const INTERRUPTED_TEXT = '(Risposta interrotta)';

/** What the goal executor wants to know about the runs of its steps. */
export interface StepListener {
  stepPaused(tx: Transaction, run: RunRow): Promise<void>;
  stepAnswered(tx: Transaction, run: RunRow, text: string, sources: string[]): Promise<void>;
  stepFailed(tx: Transaction, run: RunRow, error: AppError): Promise<void>;
}

export interface RunExecutorOptions {
  db: Database;
  runs: RunRepository;
  conversations: ConversationRepository;
  context: RunContextBuilder;
  registry: ToolRegistry<ToolServices>;
  services: () => ToolServices;
  steps: () => StepListener;
  permissions: PermissionService;
  usage: UsageService;
  notifications: NotificationService;
  streams: RunStreams;
  events: UserEvents;
  audit: AuditLog;
  jobs: JobQueue;
  model: ChatModel;
  metrics: Metrics;
  clock: Clock;
  logger: Logger;
  secret: Uint8Array;
  /** Groups the maintenance of a conversation after several messages in a row. */
  maintenanceDelayMs: number;
}

/** Another worker has taken the run: this one must stop without touching anything. */
class RunLost extends Error {}

const CANCELLED = new AppError('cancelled', 'Operazione annullata');

/** Executes agent runs. Every step is saved, so any worker can continue what another one began. */
export class RunExecutor {
  constructor(private readonly options: RunExecutorOptions) {}

  async execute(runId: string, job: JobContext): Promise<void> {
    const { runs, streams, logger } = this.options;
    const executor = randomUUID();
    const run = await runs.take(runId, executor);
    if (!run) return;
    if (run.kind === 'voice') {
      await this.executeVoice(run, executor, job.signal).catch((error: unknown) => {
        if (!(error instanceof RunLost)) throw error;
      });
      return;
    }

    const cancelled = new AbortController();
    const stopListening = await streams.onCancel(run.id, () => cancelled.abort(CANCELLED));
    const publisher = await streams.open(run.id, run.state?.text ?? '', run.activities);
    // The devices that did not start it can follow it from here.
    if (run.kind === 'chat') this.announce(run, 'running');
    let state = run.state;
    try {
      if (run.cancel_requested) cancelled.abort(CANCELLED);
      cancelled.signal.throwIfAborted();
      const user = await getUser(this.options.db, run.user_id);
      await this.options.usage.assertTokens(user);
      const settings = await getSettings(this.options.db, user.id);
      const conversation = run.conversation_id
        ? await this.options.conversations.get(user.id, run.conversation_id)
        : null;
      state ??= stateFromHistory(
        conversation
          ? await this.options.conversations.messagesAfter(
              conversation.id,
              conversation.summarized_seq,
              HISTORY_MESSAGES,
            )
          : [],
      );
      const prepared = await this.options.context.build({
        user,
        agentId: run.agent_id,
        mode: run.mode,
        channel: run.kind === 'chat' ? 'chat' : 'background',
        memoryEnabled: settings.memoryEnabled,
        query: lastUserText(state.messages),
        summary: run.kind === 'chat' ? conversation?.summary : null,
        projectId: conversation?.project_id,
      });

      await streams.publish({
        type: 'run.snapshot',
        runId: run.id,
        status: 'running',
        text: state.text,
        activities: publisher.listActivities(),
      });
      const outcome = await runAgent({
        ...this.runnerOptions(run, executor, user, prepared, state, publisher),
        model: this.options.model,
        userRef: userReference(user.id, this.options.secret),
        signal: AbortSignal.any([job.signal, cancelled.signal]),
        decisions: await this.decisions(run.id),
      });
      await publisher.drain();
      if (outcome.status === 'completed') {
        await this.complete(run, executor, outcome.state, publisher);
      } else {
        await this.pause(run, executor, user, outcome.state, outcome.approvals, publisher);
      }
    } catch (error) {
      await publisher.drain();
      if (error instanceof RunLost) return;
      if (cancelled.signal.aborted || (await this.isCancelled(run, error))) {
        await this.interrupt(run, executor, state, publisher, null);
        return;
      }
      // Shutting down: the queue gives the run to another worker, which starts from the checkpoint.
      if (job.signal.aborted) throw error;
      const known = isAppError(error);
      const worthRetrying = known ? run.kind === 'step' && error.retryable : true;
      if (worthRetrying && !job.lastAttempt) throw error;
      if (!known) logger.error({ err: error, runId: run.id }, 'run failed');
      await this.interrupt(run, executor, state, publisher, toAppError(error));
    } finally {
      stopListening();
    }
  }

  /** The job was abandoned, for example because it crashed the process again and again. */
  async abandon(runId: string, error: AppError): Promise<void> {
    const executor = randomUUID();
    const run = await this.options.runs.take(runId, executor);
    if (!run) return;
    const publisher = await this.options.streams.open(
      run.id,
      run.state?.text ?? '',
      run.activities,
    );
    await this.interrupt(run, executor, run.state, publisher, error);
  }

  private async isCancelled(run: RunRow, error: unknown): Promise<boolean> {
    if (!isAppError(error) || error.code !== 'cancelled') return false;
    const current = await this.options.runs.find(run.user_id, run.id);
    return current?.cancel_requested ?? false;
  }

  private async decisions(runId: string): Promise<Map<string, CallDecision>> {
    const approvals = await this.options.runs.approvalsOf(runId);
    return new Map(
      approvals
        .filter((approval) => approval.status !== 'pending')
        .map((approval) => [
          approval.call_id,
          {
            approved: approval.status === 'approved',
            note:
              approval.status === 'expired'
                ? 'la richiesta è scaduta senza risposta'
                : approval.note,
          },
        ]),
    );
  }

  private runnerOptions(
    run: RunRow,
    executor: string,
    user: UserRow,
    prepared: PreparedAgent,
    state: RunState,
    publisher: RunPublisher | null,
  ) {
    const { runs, permissions, audit, metrics, usage, db, clock, logger } = this.options;
    // What the stored state already includes has been counted when it was stored.
    let counted: Usage = run.state?.usage ?? ZERO_USAGE;

    const hooks: RunnerHooks<ToolServices> = {
      authorize: (input) => permissions.authorize(user.id, run.mode, input),
      claim: (call, tool) =>
        runs.claimExecution({
          runId: run.id,
          callId: call.id,
          userId: user.id,
          tool: tool.name,
        }),
      onToolFinished: async ({ call, tool, risk, outcome, summary, output }) => {
        metrics.toolCalls.inc({
          tool: this.options.registry.get(tool) ? tool : 'unknown',
          outcome,
        });
        await runs.recordExecution({
          runId: run.id,
          callId: call.id,
          userId: user.id,
          tool,
          outcome,
          summary,
          output,
        });
        if (risk === null || risk === 'read_internal') return;
        await audit.record({
          userId: user.id,
          actor: 'agent',
          action: `tool.${tool}`,
          target: summary,
          outcome:
            outcome === 'completed' ? 'success' : outcome === 'denied' ? 'denied' : 'failure',
          metadata: { agent: run.agent_id, risk, runId: run.id },
        });
      },
      onInjection: async ({ tool, source, findings }) => {
        metrics.injections.inc({ tool });
        await audit.record({
          userId: user.id,
          actor: 'system',
          action: 'security.prompt_injection',
          target: source,
          outcome: 'denied',
          metadata: { tool, findings, runId: run.id },
        });
      },
      onCheckpoint: async (current) => {
        const delta = subtractUsage(current.usage, counted);
        const saved = await db.transaction(async (tx) => {
          const owned = await runs.checkpoint(
            tx,
            run.id,
            executor,
            current,
            publisher?.listActivities() ?? [],
          );
          if (owned) await usage.recordTokens(user.id, delta, tx);
          return owned;
        });
        if (!saved) throw new RunLost();
        counted = current.usage;
      },
      ...(publisher
        ? {
            onActivity: (activity) => publisher.activity(activity),
            onText: (text) => publisher.write(text),
            onTextReset: (length) => publisher.reset(length),
          }
        : {}),
    };

    return {
      agent: prepared.agent,
      system: prepared.system,
      tools: prepared.tools,
      state,
      hooks,
      now: clock,
      context: {
        userId: user.id,
        runId: run.id,
        conversationId: run.conversation_id,
        locale: user.locale,
        timezone: user.timezone,
        logger,
        services: this.options.services(),
      },
    };
  }

  private async complete(
    run: RunRow,
    executor: string,
    state: RunState,
    publisher: RunPublisher,
  ): Promise<void> {
    const { db, runs, usage, streams, metrics } = this.options;
    const activities = publisher.listActivities();
    const message = await db.transaction(async (tx) => {
      const stored = await runs.lock(tx, run);
      const owned = await runs.finish(tx, run.id, 'completed', { executor, activities });
      if (!owned) throw new RunLost();
      const saved = await this.saveAnswer(tx, run, state, activities);
      // Last, because this row is shared by all that the user has in progress.
      await usage.recordTokens(
        run.user_id,
        subtractUsage(state.usage, stored?.state?.usage ?? ZERO_USAGE),
        tx,
      );
      return saved;
    });
    metrics.runs.inc({ kind: run.kind, agent: metricAgent(run), outcome: 'completed' });
    await streams.publish({
      type: 'run.completed',
      runId: run.id,
      message: message && toMessage(message),
    });
    this.announce(run, 'completed');
    await streams.forget(run.id);
  }

  /** The answer becomes a message of the conversation, or the output of a step. */
  private async saveAnswer(
    tx: Transaction,
    run: RunRow,
    state: RunState,
    activities: ToolActivity[],
  ): Promise<MessageRow | null> {
    if (run.kind === 'step') {
      await this.options.steps().stepAnswered(tx, run, state.text, state.untrustedSources);
      return null;
    }
    const conversationId = run.conversation_id as string;
    const message = await this.options.conversations.addMessage(
      {
        conversationId,
        userId: run.user_id,
        role: 'assistant',
        content: state.text,
        agentId: run.agent_id,
        runId: run.id,
        activities,
        untrustedSources: state.untrustedSources,
      },
      tx,
    );
    await this.scheduleMaintenance(tx, conversationId);
    return message;
  }

  async scheduleMaintenance(tx: Transaction, conversationId: string): Promise<void> {
    const { jobs, clock, maintenanceDelayMs } = this.options;
    await jobs.enqueue(
      tx,
      'conversation.maintain',
      { conversationId },
      {
        dedupeKey: `maintain:${conversationId}`,
        ...(maintenanceDelayMs > 0
          ? { runAt: new Date(clock().getTime() + maintenanceDelayMs) }
          : {}),
      },
    );
  }

  private async pause(
    run: RunRow,
    executor: string,
    user: UserRow,
    state: RunState,
    needs: ApprovalNeed[],
    publisher: RunPublisher,
  ): Promise<void> {
    const { db, runs, streams } = this.options;
    const paused = await db.transaction(async (tx) => {
      await runs.lock(tx, run);
      const saved = await runs.pause(tx, run.id, executor, state, publisher.listActivities());
      if (!saved) return false;
      await this.requestApprovals(tx, run, user, needs, APPROVAL_HOURS * 60);
      if (run.kind === 'step') await this.options.steps().stepPaused(tx, run);
      return true;
    });
    if (!paused) throw CANCELLED;
    const pending = await runs.approvalsOf(run.id, 'pending');
    await streams.publish({
      type: 'run.approval_required',
      runId: run.id,
      approvals: pending.map(toApproval),
    });
    this.announce(run, 'awaiting_approval');
  }

  private async requestApprovals(
    tx: Transaction,
    run: RunRow,
    user: UserRow,
    needs: readonly ApprovalNeed[],
    minutes: number,
  ): Promise<ApprovalRow[]> {
    const { runs, registry, notifications, events, clock } = this.options;
    const approvals = await runs.addApprovals(
      tx,
      run,
      needs.map((need) => ({ ...need, toolTitle: toolTitle(registry, need.tool, user.locale) })),
      new Date(clock().getTime() + minutes * 60_000),
    );
    for (const row of approvals) {
      const approval: Approval = toApproval(row);
      await notifications.notify(
        user.id,
        {
          kind: 'approval',
          text: (locale) => ({
            title: say(locale, 'JARVIS chiede la tua conferma', 'JARVIS asks for your approval'),
            body: approval.summary,
          }),
          data: {
            screen: 'approvals',
            approvalId: approval.id,
            ...(run.conversation_id ? { conversationId: run.conversation_id } : {}),
            ...(run.goal_id ? { goalId: run.goal_id } : {}),
          },
          dedupeKey: `approval:${approval.id}`,
        },
        tx,
      );
      tx.afterCommit(() => events.publish(user.id, { type: 'approval.created', approval }));
    }
    return approvals;
  }

  /** Ends a run that did not finish: cancelled when there is no error, failed otherwise. */
  private async interrupt(
    run: RunRow,
    executor: string,
    state: RunState | null,
    publisher: RunPublisher,
    error: AppError | null,
  ): Promise<void> {
    const { db, runs, streams, metrics } = this.options;
    const status = error ? 'failed' : 'cancelled';
    const activities = publisher.listActivities();
    const done = await db.transaction(async (tx) => {
      await runs.lock(tx, run);
      const owned = await runs.finish(tx, run.id, status, {
        executor,
        activities,
        ...(error ? { error: { code: error.code, message: error.message } } : {}),
      });
      if (!owned) return false;
      if (run.kind === 'chat') await this.savePartial(tx, run, state, activities);
      if (run.kind === 'step' && error) {
        await this.options.steps().stepFailed(tx, run, error);
      }
      return true;
    });
    if (!done) return;
    if (run.kind === 'voice' && error) await this.reportVoice(run, `Errore: ${error.message}`);
    metrics.runs.inc({ kind: run.kind, agent: metricAgent(run), outcome: status });
    await streams.publish(
      error
        ? {
            type: 'run.failed',
            runId: run.id,
            error: { code: error.code, message: error.message },
          }
        : { type: 'run.cancelled', runId: run.id },
    );
    this.announce(run, status);
    await streams.forget(run.id);
  }

  /** Keeps what the user already saw, above all the actions already done. */
  async savePartial(
    tx: Transaction,
    run: RunRow,
    state: RunState | null,
    activities: RunRow['activities'],
  ): Promise<void> {
    const text = state?.text.trim() ?? '';
    const acted = activities.some((activity) => activity.status === 'completed');
    if (!run.conversation_id || (!text && !acted)) return;
    await this.options.conversations.addMessage(
      {
        conversationId: run.conversation_id,
        userId: run.user_id,
        role: 'assistant',
        content: text ? `${text}\n\n${INTERRUPTED_TEXT}` : INTERRUPTED_TEXT,
        agentId: run.agent_id,
        runId: run.id,
        activities: activities.filter((activity) => activity.status !== 'running'),
        untrustedSources: state?.untrustedSources ?? [],
      },
      tx,
    );
  }

  announce(run: RunRow, status: RunRow['status']): void {
    this.options.events.publish(run.user_id, {
      type: 'run.updated',
      runId: run.id,
      // The steps of a goal and the tools of a call are not answers that a chat can follow.
      conversationId: run.kind === 'chat' ? run.conversation_id : null,
      status,
    });
  }

  // Voice ----------------------------------------------------------------------------------------

  /** Runs one tool call requested during a voice conversation, or continues it once approved. */
  async executeVoiceCall(run: RunRow, signal: AbortSignal): Promise<VoiceToolCallResponse> {
    const { runs, streams, logger } = this.options;
    const executor = randomUUID();
    const taken = await runs.take(run.id, executor);
    if (!taken) throw new AppError('conflict', 'La chiamata è già in corso');
    try {
      return await this.executeVoice(taken, executor, signal);
    } catch (error) {
      if (!isAppError(error)) logger.error({ err: error, runId: run.id }, 'voice call failed');
      const publisher = await streams.open(run.id, '', []);
      await this.interrupt(taken, executor, taken.state, publisher, toAppError(error));
      throw error;
    }
  }

  private async executeVoice(
    run: RunRow,
    executor: string,
    signal: AbortSignal,
  ): Promise<VoiceToolCallResponse> {
    const { db, runs, metrics } = this.options;
    const user = await getUser(db, run.user_id);
    const state = run.state as RunState;
    const prepared = await this.options.context.build({
      user,
      agentId: run.agent_id,
      mode: run.mode,
      channel: 'voice',
      memoryEnabled: false,
      query: '',
    });
    const options = this.runnerOptions(run, executor, user, prepared, state, null);
    const activities: ToolActivity[] = [];
    options.hooks.onActivity = (activity) => {
      if (activity.status !== 'running') activities.push(activity);
    };
    const needs = await resolvePendingCalls({
      ...options,
      signal,
      decisions: await this.decisions(run.id),
    });

    if (needs.length > 0) {
      const approvals = await db.transaction(async (tx) => {
        await runs.lock(tx, run);
        if (!(await runs.pause(tx, run.id, executor, state, []))) throw CANCELLED;
        return this.requestApprovals(tx, run, user, needs, VOICE_APPROVAL_MINUTES);
      });
      const approval = toApproval(approvals[0] as ApprovalRow);
      return {
        status: 'awaiting_approval',
        output: `Serve la conferma dell'utente sullo schermo per: ${approval.summary}`,
        approval,
      };
    }

    const output = lastToolOutput(state.messages);
    await db.transaction(async (tx) => {
      await runs.lock(tx, run);
      if (!(await runs.finish(tx, run.id, 'completed', { executor, activities }))) {
        throw new RunLost();
      }
      await tx.query(
        `update voice_sessions set
           untrusted_sources = array(select distinct unnest(untrusted_sources || $2::text[]) limit 30),
           seen_urls = array(select distinct unnest(seen_urls || $3::text[]) limit 200),
           activities = activities || $4::jsonb
         where id = $1`,
        [
          run.voice_session_id,
          state.untrustedSources,
          extractUrls(output).slice(0, 50),
          toJson(activities),
        ],
      );
    });
    metrics.runs.inc({ kind: 'voice', agent: metricAgent(run), outcome: 'completed' });

    await this.reportVoice(run, output);
    return { status: 'completed', output };
  }

  /** The phone is waiting for the result of a call that needed approval. */
  private async reportVoice(run: RunRow, output: string): Promise<void> {
    const [decided] = await this.options.runs.approvalsOf(run.id);
    if (!decided) return;
    this.options.events.publish(run.user_id, {
      type: 'approval.resolved',
      approval: toApproval(decided),
      voiceOutput: output,
    });
  }
}

function lastToolOutput(messages: readonly ModelMessage[]): string {
  const last = messages.findLast((message) => message.role === 'tool');
  return typeof last?.content === 'string' ? last.content : '';
}

function lastUserText(messages: readonly ModelMessage[]): string {
  const last = messages.findLast((message) => message.role === 'user');
  return typeof last?.content === 'string' ? last.content : '';
}

/** Recent messages within the budget. The ones left out are in the summary, or soon will be. */
function stateFromHistory(history: readonly MessageRow[]): RunState {
  let start = history.length;
  let tokens = 0;
  while (start > 0) {
    tokens += estimateTokens((history[start - 1] as MessageRow).content);
    if (tokens > HISTORY_TOKENS && start < history.length) break;
    start -= 1;
  }
  const visible = history.slice(start);
  return createRunState(
    visible.map((message) => ({ role: message.role, content: message.content })),
    { untrustedSources: [...new Set(visible.flatMap((message) => message.untrusted_sources))] },
  );
}

function subtractUsage(total: Usage, counted: Usage): Usage {
  return {
    inputTokens: total.inputTokens - counted.inputTokens,
    cachedInputTokens: total.cachedInputTokens - counted.cachedInputTokens,
    outputTokens: total.outputTokens - counted.outputTokens,
  };
}

/** Ids of custom agents would create one metric series for each user. */
function metricAgent(run: RunRow): string {
  return /^[0-9a-f-]{36}$/.test(run.agent_id) ? 'custom' : run.agent_id;
}
