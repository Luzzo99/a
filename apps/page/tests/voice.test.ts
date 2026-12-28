import { afterEach, describe, expect, it, vi } from 'vitest';
import { voiceFiles } from '../scripts/voice-files';
import { PageVoice } from '../src/server/voice';
import { VoiceFilesSchema } from '../src/server/voice-list';

/** What the browser keeps, without a browser. */
class FakeStore {
  readonly kept = new Map<string, Uint8Array>();
  others = 1;
  begun = 0;
  problem: Error | null = null;

  parts = async () => new Set(this.kept.keys());
  write = async (part: string, data: ArrayBuffer) => {
    if (this.problem) throw this.problem;
    this.kept.set(part, new Uint8Array(data));
  };
  removeOthers = async () => void (this.others = 0);
  starts = async () => this.begun;
  setStarts = async (starts: number) => void (this.begun = starts);
  clear = async () => this.kept.clear();
}

const FOLDER = new URL('https://page.test/v1/voice/');
const speech = Uint8Array.from({ length: 20_000_000 }, (_, index) => index % 251);
const files = voiceFiles('hum', [
  ['vocoder.int8.onnx', speech],
  ['tts.json', new TextEncoder().encode('{}')],
]);
const list = VoiceFilesSchema.parse(
  JSON.parse(new TextDecoder().decode(files.get('voice.json'))) as unknown,
);
const TOTAL = speech.length + 2;

/** The site of the page. `answer` can say something else than the right file. */
function serve(answer: (name: string, times: number) => Response | null = () => null) {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: URL, { signal }: RequestInit) => {
    signal?.throwIfAborted();
    const name = url.href.slice(FOLDER.href.length);
    asked.push(name);
    const times = asked.filter((other) => other === name).length;
    return answer(name, times) ?? new Response(new Uint8Array(files.get(name) as Uint8Array));
  });
  return asked;
}
afterEach(() => vi.unstubAllGlobals());

function newVoice(store = new FakeStore()) {
  const voice = new PageVoice(list, FOLDER, { store, retryBaseMs: 1 });
  const received: number[] = [];
  const connection = new AbortController();
  const fetchIt = () => voice.fetch((bytes) => received.push(bytes), connection.signal);
  return { voice, store, received, connection, fetchIt };
}

describe('the files of the voice', () => {
  it('are small, and none is lost', () => {
    expect([...files.keys()]).toEqual([
      'vocoder-int8-onnx-0.bin',
      'vocoder-int8-onnx-1.bin',
      'vocoder-int8-onnx-2.bin',
      'tts-json-0.bin',
      'voice.json',
    ]);
    const parts = list.files[0]?.parts.map(({ name }) => files.get(name) as Uint8Array) ?? [];
    expect(Buffer.concat(parts).equals(speech)).toBe(true);
    expect(new PageVoice(list, FOLDER, { store: new FakeStore() }).size).toBe(TOTAL);
  });

  it('are none where nobody has prepared them', () => {
    const none = voiceFiles('none', []);
    expect([...none.keys()]).toEqual(['voice.json']);
    expect(JSON.parse(new TextDecoder().decode(none.get('voice.json')))).toEqual({
      id: 'none',
      files: [],
    });
  });
});

describe('fetching the voice in a page', () => {
  it('keeps every part, and tells how much has arrived', async () => {
    serve();
    const { voice, store, received, fetchIt } = newVoice();
    expect(await voice.isReady()).toBe(false);
    await fetchIt();
    expect(await voice.isReady()).toBe(true);
    expect(store.others).toBe(0);
    expect(received[0]).toBe(0);
    expect(received.at(-1)).toBe(TOTAL);
    expect(received).toEqual(received.toSorted((a, b) => a - b));
    for (const [name, data] of store.kept) {
      expect(Buffer.from(data).equals(files.get(name) as Uint8Array)).toBe(true);
    }
    await voice.remove();
    expect(await voice.isReady()).toBe(false);
  });

  it('goes on from what is already here', async () => {
    const { store, received, fetchIt } = newVoice();
    serve((name) =>
      name === 'vocoder-int8-onnx-2.bin' ? new Response(null, { status: 503 }) : null,
    );
    await expect(fetchIt()).rejects.toMatchObject({
      name: 'ModelProblem',
      it: expect.stringContaining('controlla la connessione') as string,
    });
    expect([...store.kept.keys()]).toEqual(['vocoder-int8-onnx-0.bin', 'vocoder-int8-onnx-1.bin']);
    const asked = serve();
    received.length = 0;
    await fetchIt();
    expect(received[0]).toBe(16_000_000);
    expect(asked).toEqual(['vocoder-int8-onnx-2.bin', 'tts-json-0.bin']);
  });

  it('asks again for a part that has not come whole, or is not the right one', async () => {
    const page = new TextEncoder().encode('<!DOCTYPE html><title>Accedi</title>');
    const asked = serve((name, times) => {
      if (name === 'tts-json-0.bin' && times === 1) return new Response(page);
      if (name === 'vocoder-int8-onnx-0.bin' && times === 1) return new Response(page);
      return null;
    });
    const { voice, fetchIt } = newVoice();
    await fetchIt();
    expect(await voice.isReady()).toBe(true);
    expect(asked).toHaveLength(6);
  });

  it('stops when it is told to', async () => {
    const { store, received, connection, fetchIt } = newVoice();
    serve((name) => {
      if (name === 'vocoder-int8-onnx-1.bin') connection.abort(new Error('Basta'));
      return null;
    });
    await expect(fetchIt()).rejects.toThrow();
    expect(store.kept.size).toBeLessThan(3);
    expect(received.at(-1)).toBeLessThan(TOTAL);
  });

  it('says it when the browser has no room', async () => {
    serve();
    const { store, fetchIt } = newVoice();
    store.problem = new DOMException('Too much', 'QuotaExceededError');
    await expect(fetchIt()).rejects.toMatchObject({
      name: 'ModelProblem',
      it: expect.stringContaining('non ha spazio') as string,
    });
    // Something else is not explained with a reason that is not the true one.
    store.problem = new Error('Broken');
    await expect(fetchIt()).rejects.toThrow('Broken');
  });

  it('does without a voice that has twice closed the page while it started', async () => {
    serve();
    const { voice, store, fetchIt } = newVoice();
    await fetchIt();
    store.begun = 1;
    expect(await voice.isReady()).toBe(true);
    store.begun = 2;
    await expect(voice.isReady()).rejects.toMatchObject({
      name: 'ModelProblem',
      it: expect.stringContaining('non è riuscita a partire') as string,
    });
    // Who asks for it again gets it, without downloading it another time.
    const asked = serve();
    await fetchIt();
    expect(await voice.isReady()).toBe(true);
    expect(asked).toEqual([]);
  });
});
