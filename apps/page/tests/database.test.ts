import { randomBytes } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { tidyUp } from '../../backend/src/database/upkeep';
import { START_PARAMS } from '../src/server/settings';

let db: PGlite;
beforeAll(async () => {
  db = await PGlite.create({ startParams: [...PGlite.defaultStartParams, ...START_PARAMS] });
  await db.exec('create table photos (data bytea not null)');
});
afterAll(() => db.close());

const MB = 1024 ** 2;
const add = (count: number) =>
  db.transaction(async (tx) => {
    for (let index = 0; index < count; index += 1) {
      await tx.query('insert into photos values ($1)', [randomBytes(MB)]);
    }
  });
async function sizes() {
  const { rows } = await db.query<{ table: number; journal: number }>(
    `select pg_total_relation_size('photos')::int as table,
            (select (pg_current_wal_lsn() - redo_lsn)::int from pg_control_checkpoint()) as journal`,
  );
  return rows[0]!;
}

it('gives back the room of what has been deleted, once there is much to tidy up', async () => {
  await add(1);
  await tidyUp(db);
  expect((await sizes()).journal).toBeGreaterThan(MB);

  await add(9);
  const full = await sizes();
  await db.exec('delete from photos');
  await tidyUp(db);
  const empty = await sizes();
  expect(empty.journal).toBeLessThan(MB / 10);
  expect(empty.table).toBeLessThan(full.table / 10);
  await add(10);
  expect((await sizes()).table).toBeLessThan(full.table * 1.1);
});
