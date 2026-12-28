import type { EmbeddingModel } from '@jarvis/ai-engine';
import { AppError, collapseWhitespace, truncate } from '@jarvis/shared';
import {
  MAX_DOCUMENT_BYTES,
  type Document,
  type DocumentSearchResult,
  type Page,
  type PageQuery,
} from '@jarvis/types';
import type { UserEvents } from '../core/events';
import type { IsolatedRunner, TextFormat } from '../core/isolated';
import type { JobContext, JobQueue } from '../core/jobs';
import { explain } from '../core/language';
import { toVector, type Database, type Queryable, type Transaction } from '../database/client';
import { decodeCursor, toPage } from '../database/pagination';
import { getUser, localeOf } from '../database/users';
import type { WorkRepository } from '../database/work';
import type { UsageService } from '../security/usage-service';

/** About five hundred pages. */
const MAX_TEXT_CHARS = 1_000_000;
const MAX_DOCUMENTS = 500;
const CHUNK_CHARS = 1_200;
const CHUNK_OVERLAP = 150;
const MIN_SIMILARITY = 0.2;

interface DocumentRow {
  id: string;
  user_id: string;
  name: string;
  mime_type: string;
  size: number;
  status: Document['status'];
  error: string | null;
  chunk_count: number;
  project_id: string | null;
  created_at: Date;
}

const COLUMNS = `id, user_id, name, mime_type, size, status, error, chunk_count, project_id, created_at`;

function toDocument(row: DocumentRow): Document {
  return {
    id: row.id,
    name: row.name,
    mimeType: row.mime_type,
    size: row.size,
    status: row.status,
    error: row.error,
    chunkCount: row.chunk_count,
    projectId: row.project_id,
    createdAt: row.created_at.toISOString(),
  };
}

type Format = TextFormat | 'text';

const FORMAT_BY_EXTENSION: Record<string, Format> = {
  pdf: 'pdf',
  docx: 'docx',
  xlsx: 'xlsx',
  html: 'html',
  htm: 'html',
  txt: 'text',
  md: 'text',
  markdown: 'text',
  csv: 'text',
  tsv: 'text',
  json: 'text',
  xml: 'text',
  yaml: 'text',
  yml: 'text',
  log: 'text',
};

const MIME_BY_FORMAT: Record<Format, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  html: 'text/html',
  text: 'text/plain',
};

/** Trusts the content more than the name: a wrong extension must not reach the wrong parser. */
export function detectFormat(name: string, mimeType: string, data: Uint8Array): Format | null {
  const startsWith = (text: string) =>
    Buffer.from(data.subarray(0, text.length)).toString('latin1') === text;
  if (startsWith('%PDF-')) return 'pdf';
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
  const format =
    FORMAT_BY_EXTENSION[extension] ??
    (Object.entries(MIME_BY_FORMAT).find(([, mime]) => mimeType.startsWith(mime))?.[0] as
      Format | undefined) ??
    (/^text\/|json|xml/.test(mimeType) ? 'text' : undefined);
  if (startsWith('PK')) return format === 'docx' || format === 'xlsx' ? format : null;
  if (!format || format === 'pdf' || format === 'docx' || format === 'xlsx') return null;
  // A text file never contains zero bytes, unless it is UTF-16.
  const hasMark = data[0] === 0xff || data[0] === 0xfe;
  return !hasMark && data.subarray(0, 8_192).includes(0) ? null : format;
}

export function decodeText(data: Uint8Array): string {
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data);
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    return new TextDecoder('windows-1252').decode(data);
  }
}

/** Splits a text into overlapping pieces, cutting between paragraphs or sentences when it can. */
export function chunkText(text: string, size = CHUNK_CHARS, overlap = CHUNK_OVERLAP): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + size);
    if (end < text.length) {
      const piece = text.slice(start, end);
      const cut = Math.max(
        piece.lastIndexOf('\n\n'),
        piece.lastIndexOf('. ') + 1,
        piece.lastIndexOf('\n'),
      );
      const space = piece.lastIndexOf(' ');
      if (cut > size / 2) end = start + cut;
      else if (space > size / 2) end = start + space;
    }
    const chunk = text.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    if (end >= text.length) break;
    start = Math.max(start + 1, end - overlap);
    // Do not start in the middle of a word.
    const next = text.slice(start, start + overlap).search(/\s/);
    if (next > 0) start += next + 1;
  }
  return chunks;
}

export interface DocumentServiceOptions {
  db: Database;
  jobs: JobQueue;
  events: UserEvents;
  embeddings: EmbeddingModel;
  isolated: IsolatedRunner;
  work: WorkRepository;
  usage: UsageService;
}

/** Documents of the user: text extraction, search by meaning and by words, reading. */
export class DocumentService {
  constructor(private readonly options: DocumentServiceOptions) {}

  async upload(
    userId: string,
    file: { name: string; mimeType: string; data: Uint8Array; projectId?: string | null },
  ): Promise<Document> {
    if (file.data.length === 0) throw new AppError('validation_error', 'Il file è vuoto');
    if (file.data.length > MAX_DOCUMENT_BYTES) {
      throw new AppError('payload_too_large', 'Il file supera i 10 MB');
    }
    const format = detectFormat(file.name, file.mimeType, file.data);
    if (!format) {
      throw new AppError(
        'unsupported_media_type',
        'Formato non supportato. Puoi caricare PDF, Word (DOCX), Excel (XLSX), HTML, TXT, Markdown, CSV e JSON.',
      );
    }
    return this.insert(userId, {
      name: file.name,
      mimeType: MIME_BY_FORMAT[format],
      size: file.data.length,
      projectId: file.projectId ?? null,
      upload: Buffer.from(file.data),
      content: null,
    });
  }

  /** Saves a text written by JARVIS. */
  async saveText(
    userId: string,
    input: { name: string; content: string; projectId?: string | null },
  ): Promise<Document> {
    const name = /\.[a-z]{2,4}$/i.test(input.name) ? input.name : `${input.name}.md`;
    return this.insert(userId, {
      name,
      mimeType: 'text/markdown',
      size: Buffer.byteLength(input.content),
      projectId: input.projectId ?? null,
      upload: null,
      content: input.content,
    });
  }

  private async insert(
    userId: string,
    input: {
      name: string;
      mimeType: string;
      size: number;
      projectId: string | null;
      upload: Buffer | null;
      content: string | null;
    },
  ): Promise<Document> {
    const { db, jobs, work } = this.options;
    await work.assertProject(userId, input.projectId);
    return db.transaction(async (tx) => {
      await tx.query('select 1 from users where id = $1 for update', [userId]);
      const { rows: counts } = await tx.query<{ count: number }>(
        'select count(*) as count from documents where user_id = $1',
        [userId],
      );
      if ((counts[0]?.count ?? 0) >= MAX_DOCUMENTS) {
        throw new AppError(
          'conflict',
          `Hai raggiunto il limite di ${MAX_DOCUMENTS} documenti: eliminane qualcuno`,
        );
      }
      const { rows } = await tx.query<DocumentRow>(
        `insert into documents (user_id, name, mime_type, size, project_id, upload, content)
         values ($1, $2, $3, $4, $5, $6, $7) returning ${COLUMNS}`,
        [
          userId,
          truncate(collapseWhitespace(input.name), 200),
          input.mimeType,
          input.size,
          input.projectId,
          input.upload,
          input.content,
        ],
      );
      const document = toDocument(rows[0] as DocumentRow);
      await jobs.enqueue(tx, 'document.process', { documentId: document.id }, { maxAttempts: 4 });
      this.publishAfterCommit(tx, userId, document);
      return document;
    });
  }

  /** Job: extracts the text, splits it and computes the vectors used to search it. */
  async process(documentId: string, job: JobContext): Promise<void> {
    const { db, isolated, embeddings, usage } = this.options;
    const { rows } = await db.query<
      DocumentRow & { upload: Uint8Array | null; content: string | null }
    >(`select ${COLUMNS}, upload, content from documents where id = $1`, [documentId]);
    const document = rows[0];
    if (document?.status !== 'processing') return;

    let text = document.content;
    if (text === null && document.upload) {
      const format = Object.entries(MIME_BY_FORMAT).find(
        ([, mime]) => mime === document.mime_type,
      )?.[0] as Format;
      text =
        format === 'text'
          ? decodeText(document.upload)
          : (await isolated.extractText(format, document.upload, { signal: job.signal })).text;
    }
    // PostgreSQL does not accept zero bytes inside a text.
    text = (text ?? '').replaceAll('\0', '').trim();
    if (!text) {
      throw new AppError(
        'validation_error',
        'Il documento non contiene testo leggibile. Se è una scansione, serve una versione con il testo riconosciuto.',
      );
    }
    if (text.length > MAX_TEXT_CHARS) {
      throw new AppError(
        'validation_error',
        'Il documento è troppo lungo: dividilo in parti di circa 500 pagine',
      );
    }
    const chunks = chunkText(text);
    usage.assertConsent(await getUser(db, document.user_id));
    const { vectors } = await embeddings.embed(
      chunks.map((chunk) => `${document.name}\n${chunk}`),
      job.signal,
    );

    await db.transaction(async (tx) => {
      // It may have been deleted in the meantime.
      const { rowCount } = await tx.query(
        `select 1 from documents where id = $1 and status = 'processing' for update`,
        [documentId],
      );
      if (rowCount === 0) return;
      await tx.query('delete from document_chunks where document_id = $1', [documentId]);
      await tx.query(
        `insert into document_chunks (document_id, user_id, embedding_model, position, content, embedding)
         select $1, $2, $3, position - 1, content, embedding::vector
         from unnest($4::text[], $5::text[]) with ordinality as chunk (content, embedding, position)`,
        [documentId, document.user_id, embeddings.id, chunks, vectors.map(toVector)],
      );
      const updated = await tx.query<DocumentRow>(
        `update documents set status = 'ready', error = null, content = $2, chunk_count = $3, upload = null
         where id = $1 returning ${COLUMNS}`,
        [documentId, text, chunks.length],
      );
      if (updated.rows[0]) {
        this.publishAfterCommit(tx, document.user_id, toDocument(updated.rows[0]));
      }
    });
  }

  async abandon(documentId: string, error: AppError): Promise<void> {
    await this.options.db.transaction(async (tx) => {
      const { rows } = await tx.query<DocumentRow>(
        `select ${COLUMNS} from documents where id = $1 and status = 'processing' for update`,
        [documentId],
      );
      const document = rows[0];
      if (!document) return;
      const failed = {
        ...document,
        status: 'failed' as const,
        error: explain(error, await localeOf(tx, document.user_id)),
      };
      await tx.query('update documents set status = $2, error = $3, upload = null where id = $1', [
        documentId,
        failed.status,
        failed.error,
      ]);
      this.publishAfterCommit(tx, document.user_id, toDocument(failed));
    });
  }

  private publishAfterCommit(tx: Transaction, userId: string, document: Document): void {
    tx.afterCommit(() =>
      this.options.events.publish(userId, { type: 'document.updated', document }),
    );
  }

  async list(userId: string, query: PageQuery & { projectId?: string }): Promise<Page<Document>> {
    const cursor = decodeCursor(query.cursor);
    const { rows } = await this.options.db.query<DocumentRow>(
      `select ${COLUMNS} from documents
       where user_id = $1 and ($2::uuid is null or project_id = $2)
         and ($3::timestamptz is null or (created_at, id) < ($3, $4::uuid))
       order by created_at desc, id desc limit $5`,
      [userId, query.projectId ?? null, cursor?.at ?? null, cursor?.id ?? null, query.limit + 1],
    );
    return toPage(rows, query.limit, toDocument, (row) => ({ at: row.created_at, id: row.id }));
  }

  async find(userId: string, id: string): Promise<Document | null> {
    const { rows } = await this.options.db.query<DocumentRow>(
      `select ${COLUMNS} from documents where user_id = $1 and id = $2`,
      [userId, id],
    );
    return rows[0] ? toDocument(rows[0]) : null;
  }

  async get(userId: string, id: string): Promise<Document> {
    const document = await this.find(userId, id);
    if (!document) throw new AppError('not_found', 'Documento non trovato');
    return document;
  }

  /** Part of the text, starting from a character position. Empty when the file was not read. */
  async read(
    userId: string,
    id: string,
    offset: number,
    length: number,
  ): Promise<{ document: Document; text: string; nextOffset: number | null }> {
    const document = await this.get(userId, id);
    if (document.status !== 'ready') return { document, text: '', nextOffset: null };
    const { rows } = await this.options.db.query<{ text: string; total: number }>(
      `select substr(content, $2::int + 1, $3::int) as text, length(content) as total
       from documents where id = $1`,
      [id, offset, length],
    );
    const { text = '', total = 0 } = rows[0] ?? {};
    return { document, text, nextOffset: offset + length < total ? offset + length : null };
  }

  async delete(userId: string, id: string): Promise<void> {
    const { rowCount } = await this.options.db.query(
      'delete from documents where user_id = $1 and id = $2',
      [userId, id],
    );
    if (rowCount === 0) throw new AppError('not_found', 'Documento non trovato');
  }

  /** Combines search by meaning and by words: each one finds what the other misses. */
  async search(
    userId: string,
    query: string,
    options: { limit: number; documentId?: string | null; snippetChars?: number },
    db: Queryable = this.options.db,
  ): Promise<DocumentSearchResult[]> {
    const { embeddings } = this.options;
    const { vectors } = await embeddings.embed([truncate(query, 2_000)]);
    const { rows } = await db.query<{
      document_id: string;
      name: string;
      position: number;
      content: string;
      score: number;
    }>(
      `with by_meaning as (
         select document_id, position,
           row_number() over (order by embedding <=> $2::vector) as rank
         from document_chunks
         where user_id = $1 and embedding_model = $3 and ($4::uuid is null or document_id = $4)
           and 1 - (embedding <=> $2::vector) >= $7
         order by embedding <=> $2::vector limit 30
       ), by_words as (
         select document_id, position,
           row_number() over (order by ts_rank(search, words) desc, position) as rank
         from document_chunks, related_query($5) as words
         where user_id = $1 and search @@ words and ($4::uuid is null or document_id = $4)
         order by ts_rank(search, words) desc, position limit 30
       )
       select chunk.document_id, document.name, chunk.position, chunk.content,
         (coalesce(1.0 / (60 + by_meaning.rank), 0) + coalesce(1.0 / (60 + by_words.rank), 0))::float8
           as score
       from by_meaning full join by_words using (document_id, position)
       join document_chunks chunk using (document_id, position)
       join documents document on document.id = chunk.document_id
       order by score desc, chunk.position limit $6`,
      [
        userId,
        toVector(vectors[0] as number[]),
        embeddings.id,
        options.documentId ?? null,
        query,
        options.limit,
        MIN_SIMILARITY,
      ],
    );
    return rows.map((row) => ({
      documentId: row.document_id,
      documentName: row.name,
      position: row.position,
      snippet: truncate(collapseWhitespace(row.content), options.snippetChars ?? 300),
      score: row.score,
    }));
  }
}
