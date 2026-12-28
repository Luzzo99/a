import type { EmbeddingModel } from '@jarvis/ai-engine';
import type { Database } from '../database/client';
import { toVector } from '../database/client';
import type { AuditLog } from '../security/audit';
import { LONGEST_PUT_ASIDE_DAYS } from './suggestion-service';

/** Deletes what is no longer needed. Durations are described in docs/SECURITY.md. */
export async function cleanUp(db: Database, audit: AuditLog): Promise<void> {
  // Used refresh tokens are kept for a while to recognise a stolen one, and for as long as the phone
  // may still need them because it has not shown a later one.
  await db.query(
    `delete from refresh_tokens t
     where expires_at < now() or used_at < now() - interval '7 days' and exists (
       select 1 from refresh_tokens later where later.session_id = t.session_id
         and later.created_at > t.created_at and later.used_at is not null
     )`,
  );
  await db.query(
    `delete from sessions where revoked_at < now() - interval '30 days'
       or not exists (select 1 from refresh_tokens t where t.session_id = sessions.id)
          and last_seen_at < now() - interval '1 day'`,
  );
  await db.query(`delete from password_resets where expires_at < now() - interval '1 day'`);
  await db.query(`delete from notifications where created_at < now() - interval '90 days'`);
  await db.query(`delete from device_commands where created_at < now() - interval '1 day'`);
  await db.query(`delete from computer_tasks where finished_at < now() - interval '90 days'`);
  await db.query(
    `delete from images where conversation_id is null and created_at < now() - interval '1 day'`,
  );
  await db.query(`delete from automation_runs where created_at < now() - interval '90 days'`);
  await db.query(`delete from usage_daily where day < current_date - 90`);
  await db.query(
    'delete from suggestion_dismissals where created_at < now() - make_interval(days => $1)',
    [LONGEST_PUT_ASIDE_DAYS],
  );
  await db.query(`delete from reports where created_at < now() - interval '365 days'`);
  await db.query(
    `delete from jobs where state = 'dead' and created_at < now() - interval '30 days'`,
  );
  await audit.purge();
}

const BATCH = 64;

/**
 * Vectors of different models cannot be compared. After the embedding model changes, memories and
 * documents are converted a little at a time; until then they are found by their words. Those of
 * who does not want an external AI are left as they are.
 */
export async function refreshEmbeddings(
  db: Database,
  embeddings: EmbeddingModel,
  { externalAi }: { externalAi: boolean },
): Promise<number> {
  const allowed = `(not $3::boolean or user_id in (select id from users where ai_consent_at is not null))`;
  const memories = await db.query<{ id: string; content: string }>(
    `select id, content from memories where embedding_model <> $1 and ${allowed} limit $2`,
    [embeddings.id, BATCH, externalAi],
  );
  if (memories.rows.length > 0) {
    const { vectors } = await embeddings.embed(memories.rows.map((row) => row.content));
    for (const [index, row] of memories.rows.entries()) {
      // The content is compared too: it may have been edited in the meantime.
      await db.query(
        `update memories set embedding = $3::vector, embedding_model = $4
         where id = $1 and content = $2`,
        [row.id, row.content, toVector(vectors[index] as number[]), embeddings.id],
      );
    }
  }
  const chunks = await db.query<{ document_id: string; position: number; content: string }>(
    `select document_id, position, content from document_chunks
     where embedding_model <> $1 and ${allowed} limit $2`,
    [embeddings.id, BATCH, externalAi],
  );
  if (chunks.rows.length > 0) {
    const { vectors } = await embeddings.embed(chunks.rows.map((row) => row.content));
    for (const [index, row] of chunks.rows.entries()) {
      await db.query(
        `update document_chunks set embedding = $3::vector, embedding_model = $4
         where document_id = $1 and position = $2`,
        [row.document_id, row.position, toVector(vectors[index] as number[]), embeddings.id],
      );
    }
  }
  return memories.rows.length + chunks.rows.length;
}
