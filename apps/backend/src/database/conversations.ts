import { AppError, plainText, truncate } from '@jarvis/shared';
import {
  NO_CITATIONS,
  type Attachment,
  type Citations,
  type Conversation,
  type Correction,
  type Message,
  type MessageSearchResult,
  type Page,
  type PageQuery,
  type ToolActivity,
  type UpdateConversationRequest,
} from '@jarvis/types';
import { buildUpdate, toJson, type Database, type Queryable } from './client';
import { decodeCursor, toPage } from './pagination';
import { HEADLINE_OPTIONS, searchWords } from './search';

export interface ConversationRow {
  id: string;
  user_id: string;
  project_id: string | null;
  agent_id: string;
  title: string | null;
  title_locked: boolean;
  archived: boolean;
  summary: string | null;
  summarized_seq: number;
  learned_seq: number;
  last_message_at: Date | null;
  last_message_preview: string | null;
  created_at: Date;
}

export interface StoredCorrection extends Correction {
  /** How the answer began, when others have come after it. */
  about: string | null;
}

export interface MessageRow {
  id: string;
  seq: number;
  conversation_id: string;
  role: 'user' | 'assistant';
  content: string;
  agent_id: string | null;
  run_id: string | null;
  source: Message['source'];
  attachments: Attachment[];
  correction: StoredCorrection | null;
  /** How much of the answer before it had been read aloud, when the user talked over it. */
  heard: number | null;
  activities: ToolActivity[];
  citations: Citations | null;
  untrusted_sources: string[];
  created_at: Date;
}

const MESSAGE_COLUMNS = `id, seq, conversation_id, role, content, agent_id, run_id, source, attachments,
  correction, heard, activities, citations, untrusted_sources, created_at`;

export function toConversation(row: ConversationRow): Conversation {
  return {
    id: row.id,
    title: row.title,
    agentId: row.agent_id,
    projectId: row.project_id,
    archived: row.archived,
    lastMessagePreview: row.last_message_preview,
    lastMessageAt: row.last_message_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  };
}

export function toMessage(row: MessageRow): Message {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    role: row.role,
    content: row.content,
    agentId: row.agent_id,
    runId: row.run_id,
    source: row.source,
    attachments: row.attachments,
    correction: row.correction && {
      messageId: row.correction.messageId,
      reason: row.correction.reason,
    },
    activities: row.activities,
    citations: row.citations ?? NO_CITATIONS,
    createdAt: row.created_at.toISOString(),
  };
}

/** Most texts rest on no page: for them there is nothing to store. */
export function citationsToJson(citations: Citations | null | undefined): string | null {
  return citations && Object.values(citations).some((list) => list.length > 0)
    ? toJson(citations)
    : null;
}

export interface NewMessage {
  conversationId: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  attachments?: Attachment[];
  correction?: StoredCorrection | null;
  heard?: number | null;
  /** How the list of conversations sums it up, when it is not by its first words. */
  preview?: string;
  agentId?: string | null;
  runId?: string | null;
  source?: Message['source'];
  activities?: ToolActivity[];
  citations?: Citations | null;
  untrustedSources?: string[];
  externalId?: string | null;
}

export class ConversationRepository {
  constructor(private readonly db: Database) {}

  async create(
    userId: string,
    input: { agentId: string; projectId: string | null; title?: string },
    db: Queryable = this.db,
  ): Promise<ConversationRow> {
    const { rows } = await db.query<ConversationRow>(
      `insert into conversations (user_id, agent_id, project_id, title, title_locked)
       values ($1, $2, $3, $4, $5) returning *`,
      [userId, input.agentId, input.projectId, input.title ?? null, input.title !== undefined],
    );
    return rows[0] as ConversationRow;
  }

  async find(userId: string, id: string, db: Queryable = this.db): Promise<ConversationRow | null> {
    const { rows } = await db.query<ConversationRow>(
      'select * from conversations where user_id = $1 and id = $2',
      [userId, id],
    );
    return rows[0] ?? null;
  }

  async get(userId: string, id: string, db: Queryable = this.db): Promise<ConversationRow> {
    const row = await this.find(userId, id, db);
    if (!row) throw new AppError('not_found', 'Conversazione non trovata');
    return row;
  }

  async list(
    userId: string,
    query: PageQuery & { archived?: boolean; projectId?: string },
  ): Promise<Page<Conversation>> {
    const cursor = decodeCursor(query.cursor);
    const { rows } = await this.db.query<ConversationRow>(
      `select * from conversations
       where user_id = $1 and archived = $2 and ($3::uuid is null or project_id = $3)
         and ($4::timestamptz is null or (coalesce(last_message_at, created_at), id) < ($4, $5::uuid))
       order by coalesce(last_message_at, created_at) desc, id desc limit $6`,
      [
        userId,
        query.archived ?? false,
        query.projectId ?? null,
        cursor?.at ?? null,
        cursor?.id ?? null,
        query.limit + 1,
      ],
    );
    return toPage(rows, query.limit, toConversation, (row) => ({
      at: row.last_message_at ?? row.created_at,
      id: row.id,
    }));
  }

  async update(
    userId: string,
    id: string,
    patch: UpdateConversationRequest,
  ): Promise<ConversationRow> {
    const update = buildUpdate(
      {
        title: patch.title,
        title_locked: patch.title === undefined ? undefined : true,
        archived: patch.archived,
        project_id: patch.projectId,
      },
      3,
    );
    if (!update) return this.get(userId, id);
    const { rows } = await this.db.query<ConversationRow>(
      `update conversations set ${update.sql} where user_id = $1 and id = $2 returning *`,
      [userId, id, ...update.params],
    );
    if (!rows[0]) throw new AppError('not_found', 'Conversazione non trovata');
    return rows[0];
  }

  async delete(userId: string, id: string): Promise<void> {
    const rowCount = await this.db.transaction(async (tx) => {
      // Whoever is writing an answer locks its run first and the conversation later.
      await tx.query('select 1 from agent_runs where conversation_id = $1 order by id for update', [
        id,
      ]);
      const deleted = await tx.query('delete from conversations where user_id = $1 and id = $2', [
        userId,
        id,
      ]);
      return deleted.rowCount;
    });
    if (rowCount === 0) throw new AppError('not_found', 'Conversazione non trovata');
  }

  /** Returns null when a message with the same external id is already stored. */
  async addMessage(message: NewMessage, db: Queryable = this.db): Promise<MessageRow | null> {
    const { rows } = await db.query<MessageRow>(
      `insert into messages (conversation_id, user_id, role, content, agent_id, run_id, source,
         activities, untrusted_sources, external_id, attachments, citations, correction, heard)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       on conflict (conversation_id, external_id) do nothing returning ${MESSAGE_COLUMNS}`,
      [
        message.conversationId,
        message.userId,
        message.role,
        message.content,
        message.agentId ?? null,
        message.runId ?? null,
        message.source ?? 'text',
        toJson(message.activities ?? []),
        message.untrustedSources ?? [],
        message.externalId ?? null,
        toJson(message.attachments ?? []),
        citationsToJson(message.citations),
        message.correction ? toJson(message.correction) : null,
        message.heard ?? null,
      ],
    );
    const row = rows[0];
    if (!row) return null;
    const beginning = message.preview ?? plainText(message.content.slice(0, 2_000));
    await db.query(
      `update conversations set last_message_at = $2, last_message_preview = $3,
         title = case when title is null and $4 = 'user' then $5 else title end
       where id = $1`,
      [
        message.conversationId,
        row.created_at,
        truncate(beginning, 140),
        message.role,
        truncate(beginning, 60),
      ],
    );
    return row;
  }

  async findByExternalId(conversationId: string, externalId: string, db: Queryable = this.db) {
    const { rows } = await db.query<MessageRow>(
      `select ${MESSAGE_COLUMNS} from messages where conversation_id = $1 and external_id = $2`,
      [conversationId, externalId],
    );
    return rows[0] ?? null;
  }

  /** Something JARVIS has written in a conversation, and whether anything has been said since. */
  async findAnswer(
    conversationId: string,
    id: string,
  ): Promise<(MessageRow & { followed: boolean }) | null> {
    const { rows } = await this.db.query<MessageRow & { followed: boolean }>(
      `select ${MESSAGE_COLUMNS}, exists (
         select 1 from messages later
         where later.conversation_id = messages.conversation_id and later.seq > messages.seq
       ) as followed
       from messages where conversation_id = $1 and id = $2 and role = 'assistant'`,
      [conversationId, id],
    );
    return rows[0] ?? null;
  }

  /** Newest messages first, one page at a time. */
  async listMessages(
    userId: string,
    conversationId: string,
    query: PageQuery,
  ): Promise<Page<Message>> {
    await this.get(userId, conversationId);
    const before = query.cursor && /^\d{1,15}$/.test(query.cursor) ? Number(query.cursor) : null;
    const { rows } = await this.db.query<MessageRow>(
      `select ${MESSAGE_COLUMNS} from messages
       where conversation_id = $1 and ($2::bigint is null or seq < $2)
       order by seq desc limit $3`,
      [conversationId, before, query.limit + 1],
    );
    const visible = rows.slice(0, query.limit);
    return {
      items: visible.map(toMessage),
      nextCursor: rows.length > query.limit ? String(visible.at(-1)?.seq) : null,
    };
  }

  /** Messages after a position, oldest first. When there are too many, keeps the most recent. */
  async messagesAfter(
    conversationId: string,
    seq: number,
    limit: number,
    db: Queryable = this.db,
  ): Promise<MessageRow[]> {
    const { rows } = await db.query<MessageRow>(
      `select * from (
         select ${MESSAGE_COLUMNS} from messages
         where conversation_id = $1 and seq > $2 order by seq desc limit $3
       ) recent order by seq`,
      [conversationId, seq, limit],
    );
    return rows;
  }

  /** The conversations of a project in a few words, and whether those words may be of others. */
  async ofProject(
    userId: string,
    projectId: string,
    limit: number,
  ): Promise<{ title: string | null; about: string; at: Date; tainted: boolean }[]> {
    const { rows } = await this.db.query<{
      title: string | null;
      about: string;
      at: Date;
      tainted: boolean;
    }>(
      `select title, coalesce(summary, last_message_preview, '') as about,
         coalesce(last_message_at, created_at) as at,
         exists (
           select 1 from messages m where m.conversation_id = c.id and m.untrusted_sources <> '{}'
         ) as tainted
       from conversations c where user_id = $1 and project_id = $2
       order by coalesce(last_message_at, created_at) desc, id desc limit $3`,
      [userId, projectId, limit],
    );
    return rows;
  }

  /** Whether documents have been sent in a conversation. */
  /** Whether the last thing the user said was said aloud, and so the answer will be listened to. */
  async isSpoken(conversationId: string): Promise<boolean> {
    const { rows } = await this.db.query<Pick<MessageRow, 'source'>>(
      `select source from messages where conversation_id = $1 and role = 'user'
       order by seq desc limit 1`,
      [conversationId],
    );
    return rows[0]?.source === 'voice';
  }

  async hasDocuments(conversationId: string): Promise<boolean> {
    const { rows } = await this.db.query<{ found: boolean }>(
      `select exists (
         select 1 from messages
         where conversation_id = $1 and attachments @> '[{"kind": "document"}]'
       ) as found`,
      [conversationId],
    );
    return rows[0]?.found ?? false;
  }

  async search(
    userId: string,
    text: string,
    limit: number,
    excludeConversationId: string | null = null,
  ): Promise<{ results: MessageSearchResult[]; tainted: boolean }> {
    const { rows } = await this.db.query<{
      id: string;
      conversation_id: string;
      title: string | null;
      role: 'user' | 'assistant';
      snippet: string;
      untrusted_sources: string[];
      created_at: Date;
    }>(
      `select m.id, m.conversation_id, c.title, m.role, m.untrusted_sources, m.created_at,
         ts_headline('italian', left(m.content, 20000), query, $4) as snippet
       from messages m join conversations c on c.id = m.conversation_id,
         typed_query($2::text[]) as query
       where m.user_id = $1 and m.search @@ query and ($5::uuid is null or m.conversation_id <> $5)
       order by ts_rank(m.search, query) desc, m.seq desc limit $3`,
      [userId, searchWords(text), limit, HEADLINE_OPTIONS, excludeConversationId],
    );
    return {
      results: rows.map((row) => ({
        messageId: row.id,
        conversationId: row.conversation_id,
        conversationTitle: row.title,
        role: row.role,
        snippet: plainText(row.snippet),
        createdAt: row.created_at.toISOString(),
      })),
      tainted: rows.some((row) => row.untrusted_sources.length > 0),
    };
  }
}
