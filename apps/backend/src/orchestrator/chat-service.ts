import type { ToolCall } from '@jarvis/ai-engine';
import { AppError } from '@jarvis/shared';
import {
  RUN_STOP_EVENTS,
  type Attachment,
  type CreateConversationRequest,
  type Conversation,
  type Correction,
  type Message,
  type RunEvent,
} from '@jarvis/types';
import type { AgentService } from '../agents/agent-service';
import { DEFAULT_AGENT_ID } from '../agents/builtin';
import type { JobQueue } from '../core/jobs';
import type { Database, Transaction } from '../database/client';
import {
  toConversation,
  toMessage,
  type ConversationRepository,
  type MessageRow,
  type NewMessage,
} from '../database/conversations';
import { getSettings, type UserRow } from '../database/users';
import type { WorkRepository } from '../database/work';
import type { DocumentService } from '../memory/document-service';
import type { ImageService } from '../memory/image-service';
import { assertUnlocked } from '../security/lock';
import type { UsageService } from '../security/usage-service';
import type { VoiceService } from '../voice/voice-service';
import { describeAttachments, SAID_TO_SIRI } from './attachments';
import { beginningOf, previewOf } from './corrections';
import type { ConversationHistory } from './history';
import type { RunExecutor } from './run-executor';
import { toApproval, type RunRepository, type RunRow } from './run-repository';
import type { RunStreams } from './run-stream';

export interface ChatServiceOptions {
  db: Database;
  conversations: ConversationRepository;
  history: ConversationHistory;
  images: ImageService;
  documents: DocumentService;
  runs: RunRepository;
  executor: RunExecutor;
  streams: RunStreams;
  agents: AgentService;
  work: WorkRepository;
  usage: UsageService;
  jobs: JobQueue;
  voice: VoiceService;
}

/** Conversations from the point of view of the app: send, watch, stop, try again. */
export class ChatService {
  constructor(private readonly options: ChatServiceOptions) {}

  async createConversation(
    userId: string,
    input: CreateConversationRequest,
  ): Promise<Conversation> {
    const { agents, conversations, work } = this.options;
    const agentId = input.agentId ?? DEFAULT_AGENT_ID;
    await agents.get(userId, agentId);
    await work.assertProject(userId, input.projectId);
    return toConversation(
      await conversations.create(userId, {
        agentId,
        projectId: input.projectId ?? null,
        title: input.title,
      }),
    );
  }

  /** An answer still being written is stopped first. */
  async deleteConversation(userId: string, conversationId: string): Promise<void> {
    const { conversations, runs, streams, executor, voice } = this.options;
    await conversations.get(userId, conversationId);
    const active = await runs.findActive(conversationId);
    if (active) await this.cancel(userId, active.id);
    // Without its session a call would go on, and nobody would pay for it.
    await voice.endAll(userId, conversationId);
    await conversations.delete(userId, conversationId);
    if (!active) return;
    await streams.close(active.id);
    executor.announce(active, 'cancelled');
  }

  /** Stores the message and queues the answer. Sending the same message again finds the same run. */
  async send(
    user: UserRow,
    conversationId: string,
    input: {
      content: string;
      attachments?: readonly Pick<Attachment, 'kind' | 'id'>[];
      /** Which answer the message corrects. */
      correction?: Correction | null;
      spoken?: boolean;
      /** Asked through Siri, by nobody knows whom. */
      siri?: boolean;
      heard?: number | null;
      clientMessageId?: string;
    },
  ): Promise<{ run: RunRow; userMessage: Message }> {
    const { db, conversations, runs, usage, jobs } = this.options;
    const conversation = await conversations.get(user.id, conversationId);
    if (input.clientMessageId) {
      const existing = await this.findSent(conversationId, input.clientMessageId);
      if (existing) return existing;
    }
    await usage.assertTokens(user);
    const { autonomyMode } = await getSettings(db, user.id);
    // Writing something new means giving up on what was waiting for a confirmation.
    const waiting = await runs.findActive(conversationId);
    if (waiting?.status === 'awaiting_approval') await this.cancel(user.id, waiting.id);

    const agentId = await this.agentOf(user.id, conversation.agent_id);
    const documents = await this.documentsIn(user.id, input.attachments ?? []);
    const corrected = input.correction && (await this.corrected(conversationId, input.correction));
    const created = await db.transaction(async (tx) => {
      const run = await runs.create(
        {
          userId: user.id,
          kind: 'chat',
          agentId,
          mode: autonomyMode,
          conversationId,
          siri: input.siri ? 'waiting' : null,
        },
        tx,
      );
      if (!run) return null;
      const attachments = await this.attach(tx, user.id, conversationId, input, documents);
      const message = await conversations.addMessage(
        {
          conversationId,
          userId: user.id,
          role: 'user',
          content: input.content,
          source: input.spoken ? 'voice' : 'text',
          heard: input.heard,
          attachments,
          ...corrected,
          ...(input.siri ? { untrustedSources: [SAID_TO_SIRI] } : {}),
          preview: input.content
            ? undefined
            : input.correction
              ? previewOf(input.correction, user.locale)
              : describeAttachments(attachments, user.locale),
          runId: run.id,
          externalId: input.clientMessageId ?? null,
        },
        tx,
      );
      if (!message) return null;
      await tx.query('update conversations set archived = false where id = $1', [conversationId]);
      await jobs.enqueue(tx, 'run.execute', { runId: run.id });
      return { run, userMessage: toMessage(message) };
    });
    if (created) return created;

    const duplicate = input.clientMessageId
      ? await this.findSent(conversationId, input.clientMessageId)
      : null;
    if (duplicate) return duplicate;
    throw new AppError(
      'conflict',
      'JARVIS sta ancora rispondendo: attendi o interrompi la risposta',
    );
  }

  /** The answer that a message corrects. When it is not the last one, its first words tell it. */
  private async corrected(
    conversationId: string,
    { messageId, reason }: Correction,
  ): Promise<Pick<NewMessage, 'correction' | 'untrustedSources'>> {
    const answer = await this.options.conversations.findAnswer(conversationId, messageId);
    if (!answer) throw new AppError('not_found', 'La risposta da correggere non c’è più');
    const about = answer.followed ? beginningOf(answer.content) : null;
    return {
      correction: { messageId, reason, about },
      // Those words may be of others, like the rest of the answer.
      untrustedSources: about ? answer.untrusted_sources : [],
    };
  }

  /** The documents of the user among what is attached. They keep on being documents like the others. */
  private async documentsIn(
    userId: string,
    attachments: readonly Pick<Attachment, 'kind' | 'id'>[],
  ): Promise<Map<string, Attachment>> {
    const found = await Promise.all(
      attachments
        .filter(({ kind }) => kind === 'document')
        .map(({ id }) => this.options.documents.get(userId, id)),
    );
    return new Map(found.map(({ id, name }) => [id, { kind: 'document', id, name }]));
  }

  /** What goes with a message, in the order in which it was chosen. */
  private async attach(
    tx: Transaction,
    userId: string,
    conversationId: string,
    { attachments = [] }: { attachments?: readonly Pick<Attachment, 'kind' | 'id'>[] },
    documents: ReadonlyMap<string, Attachment>,
  ): Promise<Attachment[]> {
    const photos = await this.options.images.attach(
      tx,
      userId,
      conversationId,
      attachments.filter(({ kind }) => kind === 'image').map(({ id }) => id),
    );
    return attachments.map(({ kind, id }) => {
      const attachment = kind === 'image' ? photos.get(id) : documents.get(id);
      if (attachment) return attachment;
      throw new AppError('not_found', 'La foto non è più disponibile: allegala di nuovo');
    });
  }

  /**
   * Goes on with a conversation without a new message, starting from the use of a tool: this is how
   * the outcome of a long task gets to whoever asked for it. False while something else is being
   * answered there. `claim` makes sure that it happens once.
   */
  async goOn(
    user: UserRow,
    conversationId: string,
    call: ToolCall,
    claim: (tx: Transaction) => Promise<boolean>,
  ): Promise<boolean> {
    const { db, conversations, history, runs, usage, jobs } = this.options;
    const conversation = await conversations.get(user.id, conversationId);
    await usage.assertTokens(user);
    if (await runs.findActive(conversationId)) return false;
    const { autonomyMode } = await getSettings(db, user.id);
    const agentId = await this.agentOf(user.id, conversation.agent_id);
    // What was asked through Siri goes on with no more rights than that, and nobody is waiting.
    const siri = (await runs.last(conversationId))?.siri ? 'left' : null;
    const state = await history.open(conversation, undefined, siri !== null);
    state.messages.push({ role: 'assistant', content: '', toolCalls: [call] });
    state.pending = [call];
    return db.transaction(async (tx) => {
      await assertUnlocked(tx, user.id);
      const run = await runs.create(
        { userId: user.id, kind: 'chat', agentId, mode: autonomyMode, conversationId, state, siri },
        tx,
      );
      if (!run) return false;
      if (!(await claim(tx))) throw new AppError('conflict', 'È già stato fatto');
      await jobs.enqueue(tx, 'run.execute', { runId: run.id });
      return true;
    });
  }

  private async findSent(conversationId: string, clientMessageId: string) {
    const { conversations, db } = this.options;
    const message = await conversations.findByExternalId(conversationId, clientMessageId);
    if (!message?.run_id) return null;
    const { rows } = await db.query<RunRow>('select * from agent_runs where id = $1', [
      message.run_id,
    ]);
    return rows[0] ? { run: rows[0], userMessage: toMessage(message) } : null;
  }

  /** A custom agent may have been deleted after the conversation began. */
  private async agentOf(userId: string, agentId: string): Promise<string> {
    return (await this.options.agents.find(userId, agentId)) ? agentId : DEFAULT_AGENT_ID;
  }

  /**
   * Answers again after a failure or an interruption, without repeating the question. Asked twice, by
   * a phone that has not heard the answer, it is done once.
   */
  async retry(user: UserRow, runId: string): Promise<RunRow> {
    const { db, runs, usage, jobs } = this.options;
    const previous = await this.getRun(user.id, runId);
    if (previous.kind !== 'chat' || !['failed', 'cancelled'].includes(previous.status)) {
      throw new AppError('conflict', 'Questa risposta non si può ripetere');
    }
    const existing = await this.findRetry(previous);
    if (existing) return existing;
    await usage.assertTokens(user);
    const { autonomyMode } = await getSettings(db, user.id);
    const agentId = await this.agentOf(user.id, previous.agent_id);
    const run = await db.transaction(async (tx) => {
      const newer = await tx.query(
        'select 1 from agent_runs where conversation_id = $1 and created_at > $2 and id <> $3',
        [previous.conversation_id, previous.created_at, previous.id],
      );
      if (newer.rowCount > 0) return null;
      const created = await runs.create(
        {
          userId: user.id,
          kind: 'chat',
          agentId,
          mode: autonomyMode,
          conversationId: previous.conversation_id,
        },
        tx,
      );
      if (created) await jobs.enqueue(tx, 'run.execute', { runId: created.id });
      return created;
    });
    const duplicate = run ?? (await this.findRetry(previous));
    if (duplicate) return duplicate;
    throw new AppError('conflict', 'La conversazione è già andata avanti');
  }

  /** The run that has taken the place of another, if nobody has written anything since. */
  private async findRetry(previous: RunRow): Promise<RunRow | null> {
    const { rows } = await this.options.db.query<RunRow>(
      `select * from agent_runs r
       where conversation_id = $1 and created_at > $2 and id <> $3 and kind = 'chat'
         and not exists (
           select 1 from messages m
           where m.conversation_id = $1 and m.role = 'user' and m.created_at > $2
         )
       order by created_at desc limit 1`,
      [previous.conversation_id, previous.created_at, previous.id],
    );
    return rows[0] ?? null;
  }

  async getRun(userId: string, runId: string): Promise<RunRow> {
    const run = await this.options.runs.find(userId, runId);
    if (!run) throw new AppError('not_found', 'Esecuzione non trovata');
    return run;
  }

  async cancel(userId: string, runId: string): Promise<void> {
    const { db, runs, executor, streams } = this.options;
    const run = await this.getRun(userId, runId);
    if (await runs.requestCancel(db, runId)) {
      await streams.requestCancel(runId);
      return;
    }
    const cancelled = await db.transaction(async (tx) => {
      const current = await runs.lock(tx, run);
      if (!current || !(await runs.finish(tx, runId, 'cancelled'))) return false;
      if (current.kind === 'chat') {
        await executor.savePartial(tx, current, current.state, current.activities);
      }
      return true;
    });
    if (cancelled) {
      await streams.publish({ type: 'run.cancelled', runId });
      executor.announce(run, 'cancelled');
      return;
    }
    // A worker took the run between the two attempts.
    if (await runs.requestCancel(db, runId)) await streams.requestCancel(runId);
  }

  /**
   * Sends the current state of a run and then, if they are wanted, its live events until it stops.
   * Works at any moment: right after sending, after a lost connection or once the run is over.
   */
  async watch(
    userId: string,
    runId: string,
    send: (event: RunEvent) => void,
    { live: wantsMore, signal }: { live: boolean; signal: AbortSignal },
  ): Promise<void> {
    const { streams } = this.options;
    const queue: RunEvent[] = [];
    let wake: () => void = () => undefined;
    const unsubscribe = await streams.subscribe(runId, (event) => {
      queue.push(event);
      wake();
    });
    const onAbort = () => wake();
    signal.addEventListener('abort', onAbort, { once: true });

    try {
      const run = await this.getRun(userId, runId);
      const live = ['queued', 'running'].includes(run.status) ? await streams.live(runId) : null;
      const text = live?.text ?? run.state?.text ?? '';
      let length = text.length;
      send({
        type: 'run.snapshot',
        runId,
        status: run.status,
        text,
        activities: live?.activities ?? run.activities,
      });
      const ending = await this.endingOf(run);
      if (ending) send(ending);
      if (ending || !wantsMore) return;

      while (!signal.aborted) {
        const event = queue.shift();
        if (!event) {
          await new Promise<void>((resolve) => {
            wake = resolve;
            if (queue.length > 0 || signal.aborted) resolve();
          });
          continue;
        }
        if (event.type === 'run.snapshot') length = event.text.length;
        if (event.type === 'run.delta') {
          // Published between the subscription and the snapshot: already in the text just sent.
          if (event.offset + event.text.length <= length) continue;
          const fresh = event.text.slice(Math.max(0, length - event.offset));
          send({ ...event, offset: length, text: fresh });
          length += fresh.length;
          continue;
        }
        send(event);
        if (RUN_STOP_EVENTS.has(event.type)) return;
      }
    } finally {
      unsubscribe();
      signal.removeEventListener('abort', onAbort);
    }
  }

  /** The event that closed the run, rebuilt from the database. Null while it is still working. */
  private async endingOf(run: RunRow): Promise<RunEvent | null> {
    switch (run.status) {
      case 'completed': {
        const { rows } = await this.options.db.query<MessageRow>(
          `select * from messages where conversation_id = $1 and run_id = $2 and role = 'assistant'`,
          [run.conversation_id, run.id],
        );
        return {
          type: 'run.completed',
          runId: run.id,
          message: rows[0] ? toMessage(rows[0]) : null,
        };
      }
      case 'failed':
        return {
          type: 'run.failed',
          runId: run.id,
          error: {
            code: (run.error_code ?? 'internal_error') as 'internal_error',
            message: run.error_message ?? 'Si è verificato un errore interno',
          },
        };
      case 'cancelled':
        return { type: 'run.cancelled', runId: run.id };
      case 'awaiting_approval':
        return {
          type: 'run.approval_required',
          runId: run.id,
          approvals: (await this.options.runs.approvalsOf(run.id, 'pending')).map(toApproval),
        };
      default:
        return null;
    }
  }
}
