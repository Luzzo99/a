import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Say } from '@jarvis/voice-engine/engine';
import { humFiles, recordingOf } from '@jarvis/voice-engine/testing';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { earsIn, voiceIn } from '../../src/voice/model-folder';
import type { ModelHome } from '../../src/voice/own-model';
import { earArchive, humArchive, humSeconds, Publisher, secondsOf } from '../support/voice';

vi.setConfig({ testTimeout: 30_000 });

let folder: string;
let publisher: Publisher;
const archive = humArchive();
beforeAll(async () => {
  publisher = await new Publisher(archive).start();
});
afterAll(() => publisher.stop());
beforeEach(async () => {
  folder = join(await mkdtemp(join(tmpdir(), 'jarvis-voice-')), 'voice');
});
afterEach(async () => {
  publisher.asked.length = 0;
  publisher.answers.length = 0;
  await rm(join(folder, '..'), { recursive: true, force: true });
});

const home = (source = publisher.source) => voiceIn(folder, { source, retryBaseMs: 1 });
const { signal } = new AbortController();
type Home = Pick<ModelHome<never, unknown>, 'fetch'>;
/** Fetches a model. Returns how many bytes there were, every time that it was told. */
async function fetchTo(place: Home): Promise<number[]> {
  const received: number[] = [];
  await place.fetch((bytes) => received.push(bytes), signal);
  return received;
}
const problem = (place: Home) =>
  fetchTo(place).then(
    () => null,
    (error: unknown) => error as { it?: string; en?: string },
  );
const text = (words: string, speed = 1): Say => ({
  text: words,
  voice: 'm3',
  language: 'it',
  speed,
});

describe('the voice in a folder', () => {
  it('is fetched once, and then speaks', async () => {
    const place = home();
    expect(await place.isReady()).toBe(false);
    const received = await fetchTo(place);
    expect(received[0]).toBe(0);
    expect(received.at(-1)).toBe(archive.length);
    expect(await place.isReady()).toBe(true);
    // The archive is not needed any more. The licence stays with the voice.
    expect(await readdir(folder)).toEqual(['files']);
    expect(await readFile(join(folder, 'files/LICENSE'), 'utf8')).toBe('MIT');

    const voice = place.open();
    await voice.ready;
    expect(secondsOf(await voice.ask(text('Ciao.')))).toBeCloseTo(humSeconds('Ciao.'), 1);
    expect(secondsOf(await voice.ask(text('Ciao.', 0.5)))).toBeCloseTo(humSeconds('Ciao.', 0.5), 1);
    voice.close();
    await expect(voice.ask(text('Ciao.'))).rejects.toThrow('closed');
    // Also for who starts after this one.
    expect(await home().isReady()).toBe(true);
    await place.remove();
    expect(existsSync(folder)).toBe(false);
  });

  it('goes on from where the connection has fallen', async () => {
    const [half, more] = [Math.round(archive.length / 2), Math.round(archive.length / 1.5)];
    publisher.answers.push(
      publisher.give(0, half),
      (_, response) => response.writeHead(503).end(),
      publisher.give(half, more),
    );
    const place = home();
    await fetchTo(place);
    expect(publisher.asked).toEqual([0, half, half, more]);
    expect(await place.isReady()).toBe(true);
  });

  it('begins again where the rest is not given', async () => {
    await mkdir(folder);
    await writeFile(join(folder, 'archive'), archive.subarray(0, 1_000));
    publisher.answers.push(publisher.give(0));
    await fetchTo(home());
    expect(publisher.asked).toEqual([1_000]);
    expect(await home().isReady()).toBe(true);
  });

  it('never opens a file that is not the right one', async () => {
    const wrong = { ...publisher.source, sha256: '0'.repeat(64) };
    expect(await problem(home(wrong))).toMatchObject({
      it: expect.stringContaining('non è quello giusto') as string,
      en: expect.stringContaining('not the right one') as string,
    });
    expect(await readdir(folder)).toEqual([]);
    // Nor one that never ends.
    const endless = { ...publisher.source, size: 1_000 };
    expect(await problem(home(endless))).toMatchObject({
      it: expect.stringContaining('non è quello giusto') as string,
    });
    expect(await readdir(folder)).toEqual([]);
  });

  it('says why the voice does not arrive', async () => {
    publisher.answers.push((_, response) => response.writeHead(404).end());
    expect((await problem(home()))?.it).toContain('versione più recente di JARVIS');
    const nobody = { ...publisher.source, url: 'http://127.0.0.1:9/voice' };
    expect((await problem(home(nobody)))?.it).toContain('collegato a Internet');
    expect(await home().isReady()).toBe(false);
  });

  it('stops at once, and leaves the voice of before when the new one is not whole', async () => {
    await fetchTo(home());
    const connection = new AbortController();
    publisher.answers.push((_, response) => void response.writeHead(200).write('Wait'));
    const waiting = home().fetch(() => undefined, connection.signal);
    await expect.poll(() => publisher.asked).toHaveLength(2);
    connection.abort(new Error('Enough'));
    await expect(waiting).rejects.toThrow('Enough');

    await rm(join(folder, 'archive'), { force: true });
    const files = humFiles();
    files.delete('voice.bin');
    const other = await new Publisher(humArchive(files)).start();
    await expect(fetchTo(home(other.source))).rejects.toThrow('voice.bin');
    await other.stop();
    expect(await home().isReady()).toBe(true);
  });

  it('is not ready with a file that is missing, or of another version', async () => {
    await fetchTo(home());
    const list = join(folder, 'files/voice.json');
    const written = await readFile(list, 'utf8');
    await writeFile(list, written.replace(/"id":"[^"]+"/, '"id":"old"'));
    expect(await home().isReady()).toBe(false);
    await writeFile(list, written);
    await writeFile(join(folder, 'files/voice.bin'), 'short');
    expect(await home().isReady()).toBe(false);
    expect((await stat(join(folder, 'files/tts.json'))).size).toBeGreaterThan(0);
  });

  it('does not even begin where there is no room for it', async () => {
    const small = voiceIn(folder, { source: publisher.source, room: 1e18 });
    expect((await problem(small))?.it).toContain('abbastanza spazio');
    expect(publisher.asked).toEqual([]);
  });

  it('tells who is waiting that the voice could not start', async () => {
    await fetchTo(home());
    await writeFile(join(folder, 'files/vocoder.int8.onnx'), 'This is not a model');
    const voice = home().open();
    await expect(voice.ask(text('Ciao.'))).rejects.toThrow();
    voice.close();
  });
});

it('keeps the ears too, which understand who speaks', async () => {
  const other = await new Publisher(earArchive()).start();
  const place = earsIn(folder, { source: other.source, retryBaseMs: 1 });
  expect(await place.isReady()).toBe(false);
  await fetchTo(place);
  expect(await place.isReady()).toBe(true);
  expect(await readFile(join(folder, 'files/NOTICE'), 'utf8')).toContain('NVIDIA');
  // A voice is not a pair of ears.
  expect(await home().isReady()).toBe(false);
  const ears = place.open();
  expect(await ears.ask(recordingOf(['ciao', 'jarvis'], { rate: 48_000 }))).toBe('ciao jarvis');
  ears.close();

  const wrong = earsIn(folder, { source: { ...other.source, url: `${publisher.url}/other` } });
  expect((await problem(wrong))?.it).toContain('ascolto privato non è quello giusto');
  await other.stop();
});
