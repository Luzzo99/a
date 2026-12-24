import { AppError } from '@jarvis/shared';
import type { Page } from '@jarvis/types';
import { z } from 'zod';

export interface Cursor {
  at: Date;
  id: string;
}

const CursorSchema = z.tuple([
  z
    .number()
    .int()
    .min(0)
    .max(Date.UTC(9999, 11, 31)),
  z.uuid(),
]);

/** Position in a list sorted by time and id. Unlike an offset it is stable while rows are added. */
export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify([cursor.at.getTime(), cursor.id])).toString('base64url');
}

export function decodeCursor(value: string | undefined): Cursor | null {
  if (!value) return null;
  try {
    const [time, id] = CursorSchema.parse(
      JSON.parse(Buffer.from(value, 'base64url').toString('utf8')),
    );
    return { at: new Date(time), id };
  } catch {
    throw new AppError('validation_error', 'Cursore non valido');
  }
}

/** Expects `limit + 1` rows: the extra one tells whether there is another page. */
export function toPage<Row, Item>(
  rows: readonly Row[],
  limit: number,
  map: (row: Row) => Item,
  cursorOf: (row: Row) => Cursor,
): Page<Item> {
  const visible = rows.slice(0, limit);
  const last = visible.at(-1);
  return {
    items: visible.map(map),
    nextCursor: rows.length > limit && last ? encodeCursor(cursorOf(last)) : null,
  };
}
