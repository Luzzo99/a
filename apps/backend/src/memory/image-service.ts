import { AppError, collapseWhitespace, truncate } from '@jarvis/shared';
import { MAX_IMAGE_BYTES, type ImageAttachment } from '@jarvis/types';
import { imageInfo } from '../core/image-info';
import type { Database, Transaction } from '../database/client';

/** An image with more pixels than this is made to exhaust the memory of whoever opens it. */
const MAX_PIXELS = 64_000_000;

interface ImageRow {
  id: string;
  name: string;
  width: number;
  height: number;
}

const toAttachment = ({ id, name, width, height }: ImageRow): ImageAttachment => ({
  kind: 'image',
  id,
  name,
  width,
  height,
});

/** The photos that go with the messages. They live as long as their conversation. */
export class ImageService {
  constructor(
    private readonly db: Database,
    /** Whether the model can look at them. */
    readonly visible: boolean,
    /** How many bytes those of one person may take. */
    private readonly room: number,
  ) {}

  async upload(userId: string, file: { name: string; data: Uint8Array }): Promise<ImageAttachment> {
    if (!this.visible) {
      throw new AppError(
        'unsupported_media_type',
        'Il modello scelto per questo server non può guardare le foto',
      );
    }
    if (file.data.length > MAX_IMAGE_BYTES) {
      throw new AppError('payload_too_large', 'La foto supera i 5 MB');
    }
    const info = imageInfo(file.data);
    if (!info) {
      throw new AppError(
        'unsupported_media_type',
        'Questa foto non si può leggere. Vanno bene JPEG, PNG, WebP e GIF.',
      );
    }
    const { mimeType, width, height } = info;
    if (width * height > MAX_PIXELS) {
      throw new AppError('payload_too_large', 'La foto è troppo grande: riducila e riprova');
    }
    return this.db.transaction(async (tx) => {
      await tx.query('select 1 from users where id = $1 for update', [userId]);
      const { rows: sums } = await tx.query<{ taken: number }>(
        'select coalesce(sum(size), 0)::bigint as taken from images where user_id = $1',
        [userId],
      );
      if ((sums[0]?.taken ?? 0) + file.data.length > this.room) {
        throw new AppError(
          'conflict',
          'Non c’è più posto per altre foto: elimina qualche conversazione che ne contiene',
        );
      }
      const { rows } = await tx.query<ImageRow>(
        `insert into images (user_id, name, mime_type, size, width, height, data)
         values ($1, $2, $3, $4, $5, $6, $7) returning id, name, width, height`,
        [
          userId,
          truncate(collapseWhitespace(file.name), 200) || 'foto',
          mimeType,
          file.data.length,
          width,
          height,
          Buffer.from(file.data),
        ],
      );
      return toAttachment(rows[0] as ImageRow);
    });
  }

  private async find(userId: string, id: string) {
    const { rows } = await this.db.query<{
      data: Uint8Array;
      mime_type: string;
      unreadable: boolean;
    }>('select data, mime_type, unreadable from images where user_id = $1 and id = $2', [
      userId,
      id,
    ]);
    return rows[0];
  }

  async read(userId: string, id: string): Promise<{ data: Uint8Array; mimeType: string }> {
    const image = await this.find(userId, id);
    if (!image) throw new AppError('not_found', 'Foto non trovata');
    return { data: image.data, mimeType: image.mime_type };
  }

  /** What the models receive: an address that holds the whole photo. Null if they cannot open it. */
  async asDataUrl(userId: string, id: string): Promise<string | null> {
    const image = await this.find(userId, id);
    if (!image || image.unreadable) return null;
    return `data:${image.mime_type};base64,${Buffer.from(image.data).toString('base64')}`;
  }

  /** From now on nobody tries to show these to a model. */
  async giveUp(userId: string, ids: readonly string[]): Promise<void> {
    await this.db.query(
      'update images set unreadable = true where user_id = $1 and id = any($2::uuid[])',
      [userId, ids],
    );
  }

  /** Forgets a photo that has not been sent. */
  async discard(userId: string, id: string): Promise<void> {
    const { rowCount } = await this.db.query(
      'delete from images where user_id = $1 and id = $2 and conversation_id is null',
      [userId, id],
    );
    if (rowCount === 0) throw new AppError('not_found', 'Foto non trovata');
  }

  /** Gives the photos to a conversation, when a message with them is sent. */
  async attach(
    tx: Transaction,
    userId: string,
    conversationId: string,
    ids: readonly string[],
  ): Promise<Map<string, ImageAttachment>> {
    if (ids.length === 0) return new Map();
    // The same message may have been sent once already, by an app that did not hear the answer.
    const { rows } = await tx.query<ImageRow>(
      `update images set conversation_id = $2
       where user_id = $1 and id = any($3::uuid[])
         and (conversation_id is null or conversation_id = $2)
       returning id, name, width, height`,
      [userId, conversationId, ids],
    );
    return new Map(rows.map((row) => [row.id, toAttachment(row)]));
  }
}
