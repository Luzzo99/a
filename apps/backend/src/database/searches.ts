import { AppError, truncate } from '@jarvis/shared';
import type { Page, PageQuery, Search, Source } from '@jarvis/types';
import { toJson, type Database } from './client';
import { decodeCursor, toPage } from './pagination';
import { searchWords } from './search';

/** The oldest ones go away. */
const MAX_SEARCHES = 500;
const MAX_ANSWER_CHARS = 20_000;

interface SearchRow {
  id: string;
  conversation_id: string | null;
  query: string;
  answer: string;
  sources: Source[];
  created_at: Date;
}

const COLUMNS = 'id, conversation_id, query, answer, sources, created_at';

function toSearch(row: SearchRow): Search {
  return {
    id: row.id,
    query: row.query,
    answer: row.answer,
    sources: row.sources,
    conversationId: row.conversation_id,
    createdAt: row.created_at.toISOString(),
  };
}

/** What was looked for on the web, with what was found. */
export class SearchRepository {
  constructor(private readonly db: Database) {}

  async add(
    userId: string,
    search: Pick<Search, 'query' | 'answer' | 'sources' | 'conversationId'>,
  ): Promise<void> {
    await this.db.query(
      `insert into searches (user_id, conversation_id, query, answer, sources)
       values ($1, $2, $3, $4, $5)`,
      [
        userId,
        search.conversationId,
        search.query,
        truncate(search.answer, MAX_ANSWER_CHARS),
        toJson(search.sources),
      ],
    );
    await this.db.query(
      `delete from searches where id in (
         select id from searches where user_id = $1 order by created_at desc, id desc offset $2
       )`,
      [userId, MAX_SEARCHES],
    );
  }

  /** From the last one. */
  async list(
    userId: string,
    query: PageQuery & { search?: string | undefined; since?: Date | undefined },
  ): Promise<Page<Search>> {
    const cursor = decodeCursor(query.cursor);
    const words = query.search ? searchWords(query.search) : [];
    // Signs alone are not something to look for.
    if (query.search && words.length === 0) return { items: [], nextCursor: null };
    const { rows } = await this.db.query<SearchRow>(
      `select ${COLUMNS} from searches
       where user_id = $1 and ($2::text[] is null or search @@ typed_query($2))
         and ($3::timestamptz is null or created_at >= $3)
         and ($4::timestamptz is null or (created_at, id) < ($4, $5::uuid))
       order by created_at desc, id desc limit $6`,
      [
        userId,
        words.length > 0 ? words : null,
        query.since ?? null,
        cursor?.at ?? null,
        cursor?.id ?? null,
        query.limit + 1,
      ],
    );
    return toPage(rows, query.limit, toSearch, (row) => ({ at: row.created_at, id: row.id }));
  }

  async get(userId: string, id: string): Promise<Search> {
    const { rows } = await this.db.query<SearchRow>(
      `select ${COLUMNS} from searches where user_id = $1 and id = $2`,
      [userId, id],
    );
    if (!rows[0]) throw new AppError('not_found', 'Ricerca non trovata');
    return toSearch(rows[0]);
  }

  async delete(userId: string, id: string): Promise<void> {
    const { rowCount } = await this.db.query(
      'delete from searches where user_id = $1 and id = $2',
      [userId, id],
    );
    if (rowCount === 0) throw new AppError('not_found', 'Ricerca non trovata');
  }

  async clear(userId: string): Promise<void> {
    await this.db.query('delete from searches where user_id = $1', [userId]);
  }
}
