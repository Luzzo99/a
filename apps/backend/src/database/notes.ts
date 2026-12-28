import { AppError } from '@jarvis/shared';
import type {
  CreateNoteRequestSchema,
  Note,
  Page,
  PageQuery,
  UpdateNoteRequest,
} from '@jarvis/types';
import type { z } from 'zod';
import { buildUpdate, type Database } from './client';
import { decodeCursor, toPage } from './pagination';
import { searchWords } from './search';
import type { WorkRepository } from './work';

interface NoteRow {
  id: string;
  project_id: string | null;
  content: string;
  created_at: Date;
  updated_at: Date;
}

const COLUMNS = 'id, project_id, content, created_at, updated_at';

function toNote(row: NoteRow): Note {
  return {
    id: row.id,
    text: row.content,
    projectId: row.project_id,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export class NoteRepository {
  constructor(
    private readonly db: Database,
    private readonly work: WorkRepository,
  ) {}

  /** The last one that was touched comes first. */
  async list(
    userId: string,
    query: PageQuery & { search?: string | undefined; projectId?: string | undefined },
  ): Promise<Page<Note>> {
    const cursor = decodeCursor(query.cursor);
    const words = query.search ? searchWords(query.search) : [];
    // Signs alone are not something to look for.
    if (query.search && words.length === 0) return { items: [], nextCursor: null };
    const { rows } = await this.db.query<NoteRow>(
      `select ${COLUMNS} from notes
       where user_id = $1 and ($2::uuid is null or project_id = $2)
         and ($3::text[] is null or search @@ typed_query($3))
         and ($4::timestamptz is null or (updated_at, id) < ($4, $5::uuid))
       order by updated_at desc, id desc limit $6`,
      [
        userId,
        query.projectId ?? null,
        words.length > 0 ? words : null,
        cursor?.at ?? null,
        cursor?.id ?? null,
        query.limit + 1,
      ],
    );
    return toPage(rows, query.limit, toNote, (row) => ({ at: row.updated_at, id: row.id }));
  }

  async get(userId: string, id: string): Promise<Note> {
    const { rows } = await this.db.query<NoteRow>(
      `select ${COLUMNS} from notes where user_id = $1 and id = $2`,
      [userId, id],
    );
    if (!rows[0]) throw new AppError('not_found', 'Nota non trovata');
    return toNote(rows[0]);
  }

  async create(userId: string, input: z.output<typeof CreateNoteRequestSchema>): Promise<Note> {
    await this.work.assertProject(userId, input.projectId);
    const { rows } = await this.db.query<NoteRow>(
      `insert into notes (user_id, project_id, content) values ($1, $2, $3) returning ${COLUMNS}`,
      [userId, input.projectId, input.text],
    );
    return toNote(rows[0] as NoteRow);
  }

  async update(userId: string, id: string, patch: UpdateNoteRequest): Promise<Note> {
    await this.work.assertProject(userId, patch.projectId);
    const update = buildUpdate({ content: patch.text, project_id: patch.projectId }, 3);
    const { rows } = await this.db.query<NoteRow>(
      `update notes set ${update ? `${update.sql}, ` : ''}updated_at = now()
       where user_id = $1 and id = $2 returning ${COLUMNS}`,
      [userId, id, ...(update?.params ?? [])],
    );
    if (!rows[0]) throw new AppError('not_found', 'Nota non trovata');
    return toNote(rows[0]);
  }

  async delete(userId: string, id: string): Promise<void> {
    const { rowCount } = await this.db.query('delete from notes where user_id = $1 and id = $2', [
      userId,
      id,
    ]);
    if (rowCount === 0) throw new AppError('not_found', 'Nota non trovata');
  }
}
