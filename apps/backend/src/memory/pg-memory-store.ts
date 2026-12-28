import type {
  Embedded,
  LearntPatch,
  MemoryFilter,
  MemoryPatch,
  MemoryRecord,
  MemoryStore,
  NewMemory,
} from '@jarvis/memory-engine';
import type { Memory, Page, PageQuery } from '@jarvis/types';
import { buildUpdate, toVector, type Database } from '../database/client';
import { decodeCursor, toPage } from '../database/pagination';

const COLUMNS = `id, user_id, kind, content, importance, pinned, project_id, corrections, source,
  conversation_id, created_at, updated_at`;

interface MemoryRow {
  id: string;
  user_id: string;
  kind: MemoryRecord['kind'];
  content: string;
  importance: number;
  pinned: boolean;
  project_id: string | null;
  corrections: number;
  source: MemoryRecord['source'];
  conversation_id: string | null;
  created_at: Date;
  updated_at: Date;
}

function toRecord(row: MemoryRow): MemoryRecord {
  return {
    id: row.id,
    userId: row.user_id,
    kind: row.kind,
    content: row.content,
    importance: row.importance,
    pinned: row.pinned,
    projectId: row.project_id,
    corrections: row.corrections,
    source: row.source,
    conversationId: row.conversation_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function toMemory({ userId: _userId, ...record }: MemoryRecord): Memory {
  return {
    ...record,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

const FILTER = `($2::text[] is null or kind = any($2)) and ($3::uuid is null or project_id = $3)`;

export class PgMemoryStore implements MemoryStore {
  constructor(private readonly db: Database) {}

  async insert(memory: NewMemory & Embedded & { corrections: number }): Promise<MemoryRecord> {
    const { rows } = await this.db.query<MemoryRow>(
      `insert into memories (user_id, kind, content, importance, pinned, project_id, source,
         conversation_id, embedding, embedding_model, corrections)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9::vector, $10, $11) returning ${COLUMNS}`,
      [
        memory.userId,
        memory.kind,
        memory.content,
        memory.importance,
        memory.pinned,
        memory.projectId,
        memory.source,
        memory.conversationId,
        toVector(memory.embedding),
        memory.embeddingModel,
        memory.corrections,
      ],
    );
    return toRecord(rows[0] as MemoryRow);
  }

  async update(
    userId: string,
    id: string,
    patch: MemoryPatch & LearntPatch & Partial<Embedded>,
  ): Promise<MemoryRecord | null> {
    const update = buildUpdate(
      {
        kind: patch.kind,
        content: patch.content,
        importance: patch.importance,
        pinned: patch.pinned,
        project_id: patch.projectId,
        corrections: patch.corrections,
        conversation_id: patch.conversationId,
        embedding: patch.embedding && toVector(patch.embedding),
        embedding_model: patch.embeddingModel,
      },
      3,
    );
    if (!update) return this.get(userId, id);
    const { rows } = await this.db.query<MemoryRow>(
      `update memories set ${update.sql}, updated_at = now()
       where user_id = $1 and id = $2 returning ${COLUMNS}`,
      [userId, id, ...update.params],
    );
    return rows[0] ? toRecord(rows[0]) : null;
  }

  async get(userId: string, id: string): Promise<MemoryRecord | null> {
    const { rows } = await this.db.query<MemoryRow>(
      `select ${COLUMNS} from memories where user_id = $1 and id = $2`,
      [userId, id],
    );
    return rows[0] ? toRecord(rows[0]) : null;
  }

  async searchByVector(userId: string, query: Embedded, limit: number, filter: MemoryFilter = {}) {
    const { rows } = await this.db.query<MemoryRow & { similarity: number }>(
      `select ${COLUMNS}, 1 - (embedding <=> $4::vector) as similarity from memories
       where user_id = $1 and embedding_model = $5 and ${FILTER}
       order by embedding <=> $4::vector limit $6`,
      [
        userId,
        filter.kinds ?? null,
        filter.projectId ?? null,
        toVector(query.embedding),
        query.embeddingModel,
        limit,
      ],
    );
    return rows.map((row) => ({ memory: toRecord(row), similarity: row.similarity }));
  }

  async searchByText(userId: string, text: string, limit: number, filter: MemoryFilter = {}) {
    const { rows } = await this.db.query<MemoryRow>(
      `select ${COLUMNS} from memories, related_query($4) as query
       where user_id = $1 and ${FILTER} and search @@ query
       order by ts_rank(search, query) desc, id limit $5`,
      [userId, filter.kinds ?? null, filter.projectId ?? null, text, limit],
    );
    return rows.map(toRecord);
  }

  async top(
    userId: string,
    limit: number,
    filter: MemoryFilter & { pinned?: true } = {},
  ): Promise<MemoryRecord[]> {
    const { rows } = await this.db.query<MemoryRow>(
      `select ${COLUMNS} from memories
       where user_id = $1 and ${FILTER} and (pinned or not $4)
       order by pinned desc, corrections desc, importance desc, updated_at desc, id limit $5`,
      [userId, filter.kinds ?? null, filter.projectId ?? null, filter.pinned ?? false, limit],
    );
    return rows.map(toRecord);
  }

  async markAccessed(userId: string, ids: string[]): Promise<void> {
    await this.db.query(
      `update memories set access_count = access_count + 1, last_accessed_at = now()
       where user_id = $1 and id = any($2::uuid[])`,
      [userId, ids],
    );
  }

  async list(userId: string, query: PageQuery & MemoryFilter): Promise<Page<Memory>> {
    const cursor = decodeCursor(query.cursor);
    const { rows } = await this.db.query<MemoryRow>(
      `select ${COLUMNS} from memories
       where user_id = $1 and ${FILTER}
         and ($4::timestamptz is null or (created_at, id) < ($4, $5::uuid))
       order by created_at desc, id desc limit $6`,
      [
        userId,
        query.kinds ?? null,
        query.projectId ?? null,
        cursor?.at ?? null,
        cursor?.id ?? null,
        query.limit + 1,
      ],
    );
    return toPage(
      rows,
      query.limit,
      (row) => toMemory(toRecord(row)),
      (row) => ({ at: row.created_at, id: row.id }),
    );
  }

  async count(userId: string): Promise<number> {
    const { rows } = await this.db.query<{ count: number }>(
      'select count(*) as count from memories where user_id = $1',
      [userId],
    );
    return rows[0]?.count ?? 0;
  }

  async delete(userId: string, id: string): Promise<boolean> {
    const { rowCount } = await this.db.query(
      'delete from memories where user_id = $1 and id = $2',
      [userId, id],
    );
    return rowCount > 0;
  }

  async deleteAll(userId: string): Promise<number> {
    const { rowCount } = await this.db.query('delete from memories where user_id = $1', [userId]);
    return rowCount;
  }
}
