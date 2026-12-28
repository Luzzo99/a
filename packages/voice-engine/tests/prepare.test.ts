import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { EAR_FILES } from '../src/ears/engine.ts';
import { EAR_MODEL_ID } from '../src/ears/model.ts';
import { FILES } from '../src/engine.ts';
import { MODEL_ID } from '../src/model.ts';
import { unzip, type Source } from '../src/prepare/bzip2.ts';
import { prepareEars, prepareVoice, type Save } from '../src/prepare/index.ts';
import { packedFiles, whole } from '../src/prepare/tar.ts';
import { earFiles, humFiles } from '../src/testing/index.ts';

const folder = mkdtempSync(join(tmpdir(), 'jarvis-voice-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
let made = 0;

/** An archive like that of the voice, made by the program that everybody uses. */
function archive(contents: Map<string, Uint8Array>): Buffer {
  made += 1;
  const inside = join(folder, String(made), 'voice');
  mkdirSync(inside, { recursive: true });
  for (const [name, data] of contents) writeFileSync(join(inside, name), data);
  execFileSync('tar', ['-cjf', 'voice.tar.bz2', 'voice'], { cwd: join(inside, '..') });
  return readFileSync(join(inside, '../voice.tar.bz2'));
}

/** In pieces of any length, as a file is read. */
function reading(data: Uint8Array, piece = 7_919): Source {
  let at = 0;
  return (buffer) => {
    const part = data.subarray(at, at + Math.min(piece, buffer.length));
    buffer.set(part);
    at += part.length;
    return part.length;
  };
}

const random = (length: number) => {
  let seed = 7;
  return Uint8Array.from({ length }, () => (seed = (seed * 48_271) % 2_147_483_647) & 0xff);
};

/** What is saved, with the pieces in which each file comes. */
function shelf() {
  const saved = new Map<string, Uint8Array>();
  const save: Save = (name, pieces) => {
    const all = [...pieces];
    saved.set(name, whole({ size: all.reduce((sum, { length }) => sum + length, 0), pieces: all }));
  };
  return { saved, save };
}

it('reads the archives of bzip2, whatever is inside', () => {
  const contents = new Map([
    ['text', new TextEncoder().encode('Buongiorno, signore. '.repeat(3_000))],
    ['random', random(1_100_000)],
    ['same', new Uint8Array(1_500_000).fill(65)],
    // Four of the same and more: they are written with their number.
    ['runs', Uint8Array.from({ length: 200_000 }, (_, i) => Math.floor(Math.log2((i % 600) + 1)))],
    ['four', new TextEncoder().encode('aaaabaaaaabaaaaaa')],
    ['one', Uint8Array.of(9)],
    ['none', new Uint8Array(0)],
  ]);
  const found = new Map(
    Array.from(packedFiles(unzip(reading(archive(contents)))), (file) => [
      file.name.replace('voice/', ''),
      whole(file),
    ]),
  );
  expect([...found.keys()].sort()).toEqual([...contents.keys()].sort());
  for (const [name, data] of contents) {
    expect(Buffer.from(found.get(name) as Uint8Array).equals(data), name).toBe(true);
  }
});

it('says when an archive is damaged, or ends too early', () => {
  const good = archive(new Map([['random', random(300_000)]]));
  const read = (data: Uint8Array) => () => [...packedFiles(unzip(reading(data)))];
  expect(read(good)).not.toThrow();
  expect(read(good.subarray(0, 200_000))).toThrow('damaged');
  expect(read(new TextEncoder().encode('<html>Not found</html>'))).toThrow('bzip2');
  const wrong = Buffer.from(good);
  wrong.fill(0xff, 20, 120);
  expect(read(wrong)).toThrow();
});

it('prepares the voice, and leaves out what is not needed', async () => {
  const contents = humFiles();
  const source = archive(
    new Map([
      ...contents,
      ['LICENSE', new TextEncoder().encode('MIT')],
      ['README.md', new TextEncoder().encode('How to use it')],
    ]),
  );
  const { saved, save } = shelf();
  const list = await prepareVoice(reading(source), save);
  expect(list.id).toBe(MODEL_ID);
  expect([...saved.keys()].sort()).toEqual([...contents.keys(), 'LICENSE', 'NOTICE'].sort());
  expect(new TextDecoder().decode(saved.get('NOTICE'))).toContain(FILES.estimator);
  for (const { name, size } of list.files) expect(saved.get(name)).toHaveLength(size);
  expect(Buffer.from(saved.get(FILES.estimator) as Uint8Array).includes('DynamicQuantize')).toBe(
    true,
  );
  expect(saved.get(FILES.vocoder)).toEqual(contents.get(FILES.vocoder));

  contents.delete(FILES.voices);
  await expect(prepareVoice(reading(archive(contents)), save)).rejects.toThrow('voice.bin');
});

it('prepares the ears, that nobody touches', async () => {
  const contents = earFiles();
  const others = ['ort.config', 'bpe.vocab', 'README.md'].map(
    (name) => [name, new TextEncoder().encode(name)] as const,
  );
  const { saved, save } = shelf();
  const list = await prepareEars(reading(archive(new Map([...contents, ...others]))), save);
  expect(list.id).toBe(EAR_MODEL_ID);
  expect([...saved.keys()].sort()).toEqual([...contents.keys(), 'NOTICE'].sort());
  expect(new TextDecoder().decode(saved.get('NOTICE'))).toContain('NVIDIA');
  for (const [name, data] of contents) expect(saved.get(name)).toEqual(data);
  for (const { name, size } of list.files) expect(saved.get(name)).toHaveLength(size);

  contents.delete(EAR_FILES.weights);
  await expect(prepareEars(reading(archive(contents)), save)).rejects.toThrow('weights');
});

it('gives a big file in pieces, and jumps over what is not read', () => {
  const contents = new Map([
    ['big', random(900_000)],
    ['small', Uint8Array.of(1, 2, 3)],
  ]);
  // One piece of the first file, and then straight to the second.
  const seen = Array.from(packedFiles(unzip(reading(archive(contents)))), ({ name, pieces }) => {
    for (const piece of pieces) return [name, piece.length < 900_000];
    return [name, null];
  });
  expect(seen.sort()).toEqual([
    ['voice/big', true],
    ['voice/small', true],
  ]);
});
