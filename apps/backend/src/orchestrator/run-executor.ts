import { randomUUID } from 'node:crypto';
import {
  citationsOfRun,
  resolvePendingCalls,
  runAgent,
  type ApprovalNeed,
  type CallDecision,
  type RunChannel,
  type RunnerHooks,
  type RunState,
  type ToolRegistry,
} from '@jarvis/agent-sdk';
import { ZERO_USAGE, type ChatModel, type ModelMessage, type Usage } from '@jarvis/ai-engine';
import {
  AppError,
  extractUrls,
  isAppError,
  plainText,
  toAppError,
  truncate,
  type Clock,
  type Logger,
} from '@jarvis/shared';
import type {
  Approval,
  Citations,
  ToolActivity,
  VoiceName,
  VoiceToolCallResponse,
} from '@jarvis/types';
import type { UserEvents } from '../core/events';
import type { JobContext, JobQueue } from '../core/jobs';
import { explain, say } from '../core/language';
import type { Metrics } from '../core/metrics';
import { toJson, type Database, type Transaction } from '../database/client';
import { toMessage, type ConversationRepository, type MessageRow } from '../database/conversations';
import { getSettings, getUser, type UserRow } from '../database/users';
import type { ImageService } from '../memory/image-service';
import type { NotificationService } from '../notifications/notification-service';
import { userReference } from '../security/crypto';
import type { PermissionService } from '../security/permission-service';
import type { UsageService } from '../security/usage-service';
import type { ToolServices } from '../tools/services';
import { SAID_TO_SIRI, withPhotos, wordsIn } from './attachments';
import type { ConversationHistory } from './history';
import { toolTitle, type PreparedAgent, type RunContextBuilder } from './run-context';
import {
  toApproval,
  type ApprovalRow,
  type RunKind,
  type RunRepository,
  type RunRow,
} from './run-repository';
import type { RunPublisher, RunStreams } from './run-stream';
import { metricAgent, type ToolRecords } from './tool-records';

const APPROVAL_HOURS = 24;
const VOICE_APPROVAL_MINUTES = 5;
export const INTERRUPTED_TEXT = '(Risposta interrotta)';

/** What the goal executor wants to know about the runs of its steps. */
export interface StepListener {
  stepPaused(tx: Transaction, run: RunRow): Promise<void>;
  stepAnswered(
    tx: Transaction,
    run: RunRow,
    answer: { text: string; citations: Citations; untrustedSources: string[] },
  ): Promise<void>;
  stepFailed(tx: Transaction, run: RunRow, error: AppError): Promise<void>;
}

export interface RunExecutorOptions {
  db: Database;
  runs: RunRepository;
  conversations: ConversationRepository;
  history: ConversationHistory;
  images: ImageService;
  context: RunContextBuilder;
  registry: ToolRegistry<ToolServices>;
  services: () => ToolServices;
  steps: () => StepListener;
  permissions: PermissionService;
  usage: UsageService;
  notifications: NotificationService;
  streams: RunStreams;
  events: UserEvents;
  records: ToolRecords;
  jobs: JobQueue;
  model: ChatModel;
  metrics: Metrics;
  clock: Clock;
  logger: Logger;
  secret: Uint8Array;
  /** The answer will be read aloud with this voice. */
  onReadAloud: (voice: VoiceName) => void;
  /** Groups the maintenance of a conversation after several messages in a row. */
  maintenanceDelayMs: number;
}

const CHANNELS: Record<RunKind, RunChannel> = {
  chat: 'chat',
  step: 'background',
  voice: 'voice',
};

/** Another worker has taken the run: this one must stop without touching anything. */
class RunLost extends Error {}

const CANCELLED = new AppError('cancelled', 'Operazione annullata');

/** Whose words an answer may repeat, apart from the user. */
const sourcesOf = (run: RunRow, state: RunState | null): string[] => [
  ...(state?.untrustedSources ?? []),
  ...(run.siri ? [SAID_TO_SIRI] : []),
];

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
      const signal = AbortSignal.any([job.signal, cancelled.signal]);
      const who = { userId: user.id, runId: run.id, agentId: run.agent_id };
      const siri = run.siri !== null;
      state ??= await this.options.history.open(
        conversation,
        {
          locale: user.locale,
          signal,
          onActivity: (activity) => publisher.activity(activity),
          onInjection: (event) => this.options.records.injection(who, event),
        },
        siri,
      );
      const readAloud = run.kind === 'chat' && !siri && settings.voice.speakReplies;
      if (readAloud) this.options.onReadAloud(settings.voice.voice);
      const prepared = await this.options.context.build({
        user,
        agentId: run.agent_id,
        mode: run.mode,
        channel: CHANNELS[run.kind],
        memoryEnabled: settings.memoryEnabled,
        personality: run.kind === 'chat' ? settings.personality : undefined,
        spoken:
          run.kind === 'chat' &&
          conversation !== null &&
          (await this.options.conversations.isSpoken(conversation.id)),
        readAloud,
        siri,
        query: wordsIn(state.messages.findLast(({ role }) => role === 'user')?.content),
        summary: run.kind === 'chat' ? conversation?.summary : null,
        projectId: conversation?.project_id,
        documents: conversation
          ? await this.options.conversations.hasDocuments(conversation.id)
          : false,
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
        model: withPhotos(this.options.model, {
          load: (id) => this.options.images.asDataUrl(user.id, id),
          giveUp: (ids) => this.options.images.giveUp(user.id, ids),
        }),
        userRef: userReference(user.id, this.options.secret),
        signal,
        decisions: await this.decisions(run.id),
      });
      await publisher.drain();
      if (outcome.status === 'completed') {
        await this.complete(run, executor, outcome.state, outcome.citations, publisher);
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
    const { runs, permissions, records, usage, db, clock, logger } = this.options;
    const who = { userId: user.id, runId: run.id, agentId: run.agent_id };
    // What the stored state already includes has been counted when it was stored.
    let counted: Usage = run.state?.usage ?? ZERO_USAGE;

    const hooks: RunnerHooks<ToolServices> = {
      authorize: (input) => permissions.authorize(user.id, run.mode, input, run.siri !== null),
      claim: (call, tool) =>
        runs.claimExecution({
          runId: run.id,
          callId: call.id,
          userId: user.id,
          tool: tool.name,
        }),
      onToolFinished: async ({ call, tool, risk, outcome, summary, output }) => {
        await runs.recordExecution({
          runId: run.id,
          callId: call.id,
          userId: user.id,
          tool,
          outcome,
          summary,
          output,
        });
        await records.used(who, { tool, risk, outcome, summary });
      },
      onInjection: (event) => records.injection(who, event),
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
        channel: CHANNELS[run.kind],
        unrecognized: run.siri !== null,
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
    citations: Citations,
    publisher: RunPublisher,
  ): Promise<void> {
    const { db, runs, usage, streams, metrics } = this.options;
    const activities = publisher.listActivities();
    const message = await db.transaction(async (tx) => {
      const stored = await runs.lock(tx, run);
      const owned = await runs.finish(tx, run.id, 'completed', { executor, activities });
      if (!owned) throw new RunLost();
      const saved = await this.saveAnswer(tx, run, state, citations, activities);
      if (stored) await this.tellLate(tx, stored, null, state.text);
      // Last, because this row is shared by all that the user has in progress.
      await usage.recordTokens(
        run.user_id,
        subtractUsage(state.usage, stored?.state?.usage ?? ZERO_USAGE),
        tx,
      );
      return saved;
    });
    metrics.runs.inc({ kind: run.kind, agent: metricAgent(run.agent_id), outcome: 'completed' });
    await streams.publish({
      type: 'run.completed',
      runId: run.id,
      message: message && toMessage(message),
    });
    this.announce(run, 'completed');
    await streams.forget(run.id);
  }

  /**
   * How a question of Siri has ended, when nobody is listening any more. Whoever was asked for a
   * confirmation has already been told where to look, and `TaskFollowUp` tells the end of a long task
   * before JARVIS goes on with it by himself.
   */
  private async tellLate(
    tx: Transaction,
    run: RunRow,
    error: AppError | null,
    answer = '',
  ): Promise<void> {
    const { runs, notifications } = this.options;
    if (run.siri !== 'left' || !run.siri_at) return;
    if ((await runs.approvalsOf(run.id, null, tx)).length > 0) return;
    // A long job on a computer has a notice of its own: until it ends nothing is ready.
    const { rowCount } = await tx.query(
      'select 1 from computer_tasks where run_id = $1 and follow_up limit 1',
      [run.id],
    );
    if (rowCount > 0) return;
    await notifications.notify(
      run.user_id,
      {
        kind: 'answer',
        text: (locale) => ({
          title: error
            ? say(locale, 'Non sono riuscito a rispondere', 'I could not answer')
            : say(locale, 'La risposta è pronta', 'The answer is ready'),
          body: error ? explain(error, locale) : truncate(plainText(answer), 300),
        }),
        data: { screen: 'chat', conversationId: run.conversation_id ?? '' },
        dedupeKey: `answer:${run.id}`,
      },
      tx,
    );
  }

  /** The answer becomes a message of the conversation, or the output of a step. */
  private async saveAnswer(
    tx: Transaction,
    run: RunRow,
    state: RunState,
    citations: Citations,
    activities: ToolActivity[],
  ): Promise<MessageRow | null> {
    const { text, untrustedSources } = state;
    if (run.kind === 'step') {
      await this.options.steps().stepAnswered(tx, run, { text, citations, untrustedSources });
      return null;
    }
    const conversationId = run.conversation_id as string;
    const message = await this.options.conversations.addMessage(
      {
        conversationId,
        userId: run.user_id,
        role: 'assistant',
        content: text,
        agentId: run.agent_id,
        runId: run.id,
        activities,
        citations,
        untrustedSources: sourcesOf(run, state),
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
    for (const [index, row] of approvals.entries()) {
      const approval: Approval = toApproval(row);
      tx.afterCommit(() => events.publish(user.id, { type: 'approval.created', approval }));
      // Whoever holds the phone can ask Siri for many things: one notice for each question is enough.
      if (run.siri && index > 0) continue;
      const others = run.siri ? approvals.length - 1 : 0;
      await notifications.notify(
        user.id,
        {
          kind: 'approval',
          text: (locale) => ({
            title: run.siri
              ? say(
                  locale,
                  'Una richiesta fatta con Siri aspetta conferma',
                  'A request made with Siri awaits your approval',
                )
              : say(locale, 'JARVIS chiede una conferma', 'JARVIS asks for your approval'),
            body:
              others > 0
                ? `${approval.summary} (${say(locale, others === 1 ? "e un'altra" : `e altre ${others}`, `and ${others} more`)})`
                : approval.summary,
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
      const stored = await runs.lock(tx, run);
      const owned = await runs.finish(tx, run.id, status, {
        executor,
        activities,
        ...(error ? { error: { code: error.code, message: error.message } } : {}),
      });
      if (!owned) return false;
      if (run.kind === 'chat') await this.savePartial(tx, run, state, activities);
      if (stored && error) await this.tellLate(tx, stored, error);
      if (run.kind === 'step' && error) {
        await this.options.steps().stepFailed(tx, run, error);
      }
      return true;
    });
    if (!done) return;
    if (run.kind === 'voice' && error) await this.reportVoice(run, `Errore: ${error.message}`);
    metrics.runs.inc({ kind: run.kind, agent: metricAgent(run.agent_id), outcome: status });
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
        citations: state && citationsOfRun(state),
        untrustedSources: sourcesOf(run, state),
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
    const prepared = await this.options.context.duringCall(user, run.agent_id);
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
           activities = activities || $4::jsonb,
           sources = sources || $5::jsonb
         where id = $1`,
        [
          run.voice_session_id,
          state.untrustedSources,
          extractUrls(output).slice(0, 50),
          toJson(activities),
          toJson(state.citations?.sources ?? []),
        ],
      );
    });
    metrics.runs.inc({ kind: 'voice', agent: metricAgent(run.agent_id), outcome: 'completed' });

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

function subtractUsage(total: Usage, counted: Usage): Usage {
  return {
    inputTokens: total.inputTokens - counted.inputTokens,
    cachedInputTokens: total.cachedInputTokens - counted.cachedInputTokens,
    outputTokens: total.outputTokens - counted.outputTokens,
  };
}
