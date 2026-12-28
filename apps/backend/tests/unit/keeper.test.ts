import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import promises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { silentLogger } from '@jarvis/shared';
import { knock } from '@jarvis/shared/door';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppLogger } from '../../src/core/logger';
import { EmbeddedDatabase } from '../../src/database/embedded';
import { Keeper, serverDoor } from '../../src/database/keeper';
import { migrate, readMigrations } from '../../src/database/migrator';

// A thousand small files at a time: some disks, and Windows, are not made for that.
vi.setConfig({ testTimeout: 60_000 });

const HOUR = 3_600_000;

describe('Keeper', () => {
  const root = mkdtempSync(join(tmpdir(), 'jarvis-dati-'));
  const model = join(root, 'modello');
  let count = 0;
  let dataDir = '';
  let now = new Date(2026, 11, 28, 9);

  beforeAll(async () => {
    const db = await EmbeddedDatabase.open(model);
    await migrate(db, silentLogger);
    await db.close();
  });
  beforeEach(() => {
    count += 1;
    dataDir = join(root, `caso-${count}`);
    now = new Date(2026, 11, 28, 9);
    cpSync(model, join(dataDir, 'pglite'), { recursive: true });
  });
  // An antivirus may still be reading them, on Windows.
  afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10 }));

  const place = (secret = 'segreto') => ({ dataDir, jwtSecret: Buffer.from(secret) });
  const keep = () =>
    new Keeper({
      config: {
        ...place(),
        database: { kind: 'pglite', dir: join(dataDir, 'pglite'), copies: join(dataDir, 'copie') },
      },
      logger: silentLogger as AppLogger,
      onBroken: () => undefined,
      clock: () => now,
    });
  const later = (hours: number) => (now = new Date(now.getTime() + hours * HOUR));

  it('makes one copy each day', async () => {
    const keeper = keep();
    const db = await keeper.open();
    const made = async () => (await keeper.copies.list()).length;
    await keeper.copyOfToday(db);
    expect(await made()).toBe(1);
    later(19);
    await keeper.copyOfToday(db);
    expect(await made()).toBe(1);
    later(2);
    await keeper.copyOfToday(db);
    expect(await made()).toBe(2);
    // A computer whose clock was wrong, and now is right.
    now = new Date(2026, 5, 1);
    await keeper.copyOfToday(db);
    await keeper.copyOfToday(db);
    expect(await made()).toBe(3);
    await db.close();
    await keeper.close();
  });

  it('says why a copy has not succeeded, and does not insist', async () => {
    const keeper = keep();
    const db = await keeper.open();
    const attempt = vi.spyOn(keeper.copies, 'make').mockRejectedValue(new Error('disco'));
    expect(await keeper.copyOfToday(db)).toEqual(new Error('disco'));
    later(1);
    expect(await keeper.copyOfToday(db)).toBeNull();
    expect(attempt).toHaveBeenCalledTimes(1);
    later(5);
    expect(await keeper.copyOfToday(db)).toEqual(new Error('disco'));
    attempt.mockRestore();
    later(6);
    expect(await keeper.copyOfToday(db)).toBeNull();
    expect(await keeper.copies.list()).toHaveLength(1);
    await db.close();
    await keeper.close();
  });

  it('leaves a copy that the server has no time to finish', async () => {
    const keeper = keep();
    const db = await keeper.open();
    const copy = keeper.copyOfToday(db);
    await vi.waitFor(() => expect(readdirSync(dataDir)).toContain('pglite-check'), 20_000);
    keeper.copies.stop();
    expect(await copy).toBeNull();
    expect(await keeper.copies.list()).toEqual([]);
    expect(readdirSync(join(dataDir, 'copie'))).toEqual([]);
    expect(existsSync(join(dataDir, 'pglite-check'))).toBe(false);
    await db.close();
    await keeper.close();
  });

  it('makes a copy before a new version changes the data', async () => {
    const first = keep();
    const db = await first.open();
    // Already up to date.
    expect(await first.copies.list()).toEqual([]);
    const last = readMigrations().at(-1)?.name;
    await db.query('delete from schema_migrations where name = $1', [last]);
    await db.close();
    await first.close();

    const second = keep();
    const again = await second.open();
    expect(await second.copies.list()).toHaveLength(1);
    expect(second.restored).toBeNull();
    await again.close();
    await second.close();
  });

  it('answers who knocks, and keeps the others away until it is closed', async () => {
    const keeper = keep();
    const db = await keeper.open();
    await expect(knock(...serverDoor(place()), 'status')).rejects.toThrow('si sta avviando');
    keeper.answer = (request) => ({ request });
    expect(await knock(...serverDoor(place()), 'status')).toEqual({ request: 'status' });
    await expect(keep().open()).rejects.toThrow('già in funzione');
    // Who does not know the secret of the server gets no answer.
    await expect(knock(...serverDoor(place('altro')), 'stop')).rejects.toThrow();
    await db.close();
    await keeper.close();
    expect(await knock(...serverDoor(place()), 'status')).toBeNull();
    const next = keep();
    await (await next.open()).close();
    await next.close();
  });

  it('lets others in after a start that has not succeeded', async () => {
    writeFileSync(join(dataDir, 'pglite/global/pg_control'), 'rovinato');
    await expect(keep().open()).rejects.toThrow();
    await expect(keep().open()).rejects.not.toThrow('già in funzione');
  });

  it('does not go back to a copy when it is the disk that has no room', async () => {
    const keeper = keep();
    const db = await keeper.open();
    await keeper.copyOfToday(db);
    await db.close();
    await keeper.close();
    writeFileSync(join(dataDir, 'pglite/global/pg_control'), 'rovinato');
    const room = vi.spyOn(promises, 'statfs');
    const real = await promises.statfs(dataDir);
    room.mockResolvedValue(Object.assign(real, { bavail: 1 }));
    syncBuiltinESMExports();
    await expect(keep().open()).rejects.toThrow('Il disco è pieno');
    room.mockRestore();
    syncBuiltinESMExports();
    expect(readdirSync(dataDir).sort()).toEqual(['copie', 'pglite']);

    const again = keep();
    await (await again.open()).close();
    expect(again.restored).not.toBeNull();
    await again.close();
  });
});
