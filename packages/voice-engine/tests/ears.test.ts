import * as ort from 'onnxruntime-web';
import { beforeAll, describe, expect, it } from 'vitest';
import { audible, cut, EAR_FILES, EarEngine } from '../src/ears/engine.ts';
import { BANDS, bandOf, featuresOf, RATE } from '../src/ears/features.ts';
import { onnxRuntime } from '../src/onnx.ts';
import type { Runtime, Values } from '../src/runtime.ts';
import { earFiles, recordingOf } from '../src/testing/index.ts';
import { readWav, resample, wav } from '../src/wav.ts';

const runtime = onnxRuntime(ort);
const files = earFiles();
const read = (name: string) => Promise.resolve(files.get(name) as Uint8Array);
const seconds = (length: number) => Math.round(length * RATE);
const tone = (hz: number, length: number, loud = 0.3) =>
  Float32Array.from(
    { length: seconds(length) },
    (_, index) => loud * Math.sin((2 * Math.PI * hz * index) / RATE),
  );

beforeAll(() => {
  ort.env.wasm.numThreads = 1;
  ort.env.logLevel = 'error';
});

describe('what the ears look at', () => {
  it('is what the model was taught with', () => {
    let seed = 7;
    const sound = Float32Array.from({ length: 8_000 }, (_, index) => {
      seed = (seed * 48_271) % 2_147_483_647;
      const noise = (seed / 2_147_483_647) * 2 - 1;
      return 0.2 * Math.sin((2 * Math.PI * (300 + index / 40) * index) / RATE) + 0.02 * noise;
    });
    const { data, moments, whole } = featuresOf(sound);
    expect([moments, whole]).toEqual([51, 50]);
    // Computed with another program, from the recipe of who has made the model.
    const known = [
      [0, 0, 3.9231],
      [5, 3, 0.2464],
      [20, 10, -0.839],
      [40, 25, -0.0734],
      [64, 49, -0.7414],
      [100, 17, -0.2182],
      [127, 30, 0.0898],
      [127, 50, 0],
    ] as const;
    for (const [band, moment, value] of known) {
      expect(data[band * moments + moment], `${band} ${moment}`).toBeCloseTo(value, 3);
    }
  });

  it('shows a note in its own band', () => {
    const sound = new Float32Array(seconds(1));
    sound.set(tone(1_000, 0.2), seconds(0.4));
    const { data, moments } = featuresOf(sound);
    const loudest = (moment: number) =>
      Array.from({ length: BANDS }, (_, band) => data[band * moments + moment] as number);
    const row = loudest(50);
    expect(row[bandOf(1_000)]).toBeGreaterThan(1.5);
    expect(loudest(10)[bandOf(1_000)]).toBeLessThan(0);
  });
});

describe('hearing', () => {
  it('writes what is said, one word after the other', async () => {
    const ears = await EarEngine.open(runtime, read);
    expect(await ears.hear(recordingOf(['ciao', 'jarvis']))).toBe('ciao jarvis');
    // Two pieces of the same word, in the same moment.
    expect(await ears.hear(recordingOf(['domani']))).toBe('domani');
    // Better written with the letters of another language, which JARVIS does not speak.
    expect(await ears.hear(recordingOf(['stop']))).toBe('stop');
    await ears.close();
  });

  it('hears any microphone: other rates, two channels, very quiet', async () => {
    const ears = await EarEngine.open(runtime, read);
    expect(await ears.hear(recordingOf(['ciao', 'stop'], { rate: 48_000 }))).toBe('ciao stop');
    expect(await ears.hear(recordingOf(['ciao', 'stop'], { rate: 44_100 }))).toBe('ciao stop');
    expect(await ears.hear(recordingOf(['ciao', 'stop'], { loud: 0.004 }))).toBe('ciao stop');
    await ears.close();
  });

  it('does not write anything when nobody speaks', async () => {
    const ears = await EarEngine.open(runtime, read);
    expect(await ears.hear(recordingOf([]))).toBe('');
    expect(await ears.hear({ sound: new Float32Array(0), rate: RATE })).toBe('');
    await ears.close();
  });

  it('hears a long speech part by part, and stops when it is told', async () => {
    const ears = await EarEngine.open(runtime, read);
    const words = Array.from({ length: 90 }, (_, index) =>
      index % 3 === 0 ? 'jarvis' : index % 3 === 1 ? 'domani' : 'ciao',
    );
    const recording = recordingOf(words);
    // Three parts, and no word is lost where they are cut.
    expect(await ears.hear(recording)).toBe(words.join(' '));

    const connection = new AbortController();
    const hearing = ears.hear(recording, connection.signal);
    connection.abort(new Error('Enough'));
    await expect(hearing).rejects.toThrow('Enough');
    await ears.close();
  });

  it('goes on from what it remembers, and jumps over what it has understood', async () => {
    const asked: Record<string, Record<string, Values>> = {};
    const targets: number[] = [];
    const looked: number[] = [];
    let opened = 0;
    /** What each moment of the sound says: a piece and how many moments to jump. Two of them are nothing. */
    const moments = [
      [0, 0],
      [2, 0],
      [1, 3],
      [2, 1],
      [2, 1],
      [0, 1],
    ] as const;
    /** The second time that the first moment is asked, there is another piece. */
    let first = 0;
    const small: Runtime = {
      open() {
        const name = (['encoder', 'decoder', 'joiner'] as const)[opened] as string;
        opened += 1;
        const floats = (values: number[], dims: number[]) => ({
          data: Float32Array.from(values),
          dims,
        });
        return Promise.resolve({
          run(inputs) {
            asked[name] = inputs;
            if (name === 'encoder') {
              return Promise.resolve({
                // The first row is the number of the moment.
                outputs: floats([0, 1, 2, 3, 4, 5, 9, 9, 9, 9, 9, 9], [1, 2, 6]),
                encoded_lengths: { data: BigInt64Array.of(6n), dims: [1] },
              });
            }
            if (name === 'decoder') {
              const piece = (inputs.targets?.data as Int32Array)[0] as number;
              const before = (inputs['states.1']?.data as Float32Array)[0] as number;
              targets.push(piece, before);
              const memory = floats([before + 1, ...Array<number>(1_279).fill(0)], [2, 1, 640]);
              return Promise.resolve({
                outputs: floats([before], [1, 1, 1]),
                states: memory,
                '162': memory,
              });
            }
            const moment = (inputs.encoder_outputs?.data as Float32Array)[0] as number;
            looked.push(moment);
            const [piece, jump] =
              moment === 0 && (first += 1) > 1 ? [2, 0] : (moments[moment] as readonly number[]);
            const scores = [0, 0, 0, 0, 0, 0, 0];
            scores[piece as number] = 1;
            scores[3 + (jump as number)] = 1;
            return Promise.resolve({ outputs: floats(scores, [1, 7, 1]) });
          },
          close: () => Promise.resolve(),
        });
      },
    };
    const known = new TextEncoder().encode('▁uno 0\n▁due 1\n<blk> 2\n');
    const ears = await EarEngine.open(small, () => Promise.resolve(known));
    expect(await ears.hear(recordingOf(['ciao']))).toBe('uno due uno');
    // The first moment is asked again, because it had something; those with nothing go on by one at least.
    expect(looked).toEqual([0, 0, 1, 2, 5]);
    // It begins from nothing, and each piece comes with the memory of those before.
    expect(targets).toEqual([2, 0, 0, 1, 1, 2, 0, 3]);
    // A hundred times a second, for a second and a tenth.
    expect(asked.encoder?.audio_signal?.dims).toEqual([1, 128, 111]);
    expect(asked.encoder?.length?.data).toEqual(BigInt64Array.of(110n));
    expect(asked.joiner?.encoder_outputs?.dims).toEqual([1, 2, 1]);
  });

  it('gives its weights to the model that needs them', async () => {
    const given: (string | undefined)[] = [];
    const watching: Runtime = {
      open: (model, weights) => {
        given.push(weights?.name);
        return runtime.open(model, weights);
      },
    };
    const ears = await EarEngine.open(watching, read);
    expect(given).toEqual([EAR_FILES.weights, undefined, undefined]);
    await ears.close();
    await expect(EarEngine.open(runtime, () => Promise.reject(new Error('gone')))).rejects.toThrow(
      'gone',
    );
  });
});

describe('the sound', () => {
  it('is cut where nobody speaks', () => {
    const sound = new Float32Array(seconds(45));
    for (let second = 0; second < 45; second += 1) {
      // Silence only between 15 and 16, and between 30 and 31.
      if (second !== 15 && second !== 30) sound.set(tone(300, 1), seconds(second));
    }
    const parts = cut(sound);
    expect(parts.reduce((sum, part) => sum + part.length, 0)).toBe(sound.length);
    expect(parts).toHaveLength(3);
    expect((parts[0] as Float32Array).length / RATE).toBeGreaterThan(15);
    expect((parts[0] as Float32Array).length / RATE).toBeLessThan(16);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(seconds(20));
    expect(cut(tone(300, 19))).toHaveLength(1);
  });

  it('becomes loud enough, without being changed when it is already', () => {
    const quiet = audible(tone(300, 1, 0.001));
    expect(Math.max(...quiet)).toBeGreaterThan(0.05);
    const good = tone(300, 1);
    expect(audible(good)).toBe(good);
    // A blow does not make the voice that follows seem loud.
    const blow = tone(300, 2, 0.005);
    blow.fill(0.9, 100, 500);
    expect(Math.max(...audible(blow).subarray(seconds(1)))).toBeGreaterThan(0.05);
    expect(audible(new Float32Array(8_000))).toHaveLength(0);
  });
});

/** A WAV file written by hand. */
function file(
  format: number,
  bits: number,
  channels: number,
  values: number[],
  extra = '',
): Uint8Array {
  const bytes = bits / 8;
  const view = new DataView(new ArrayBuffer(44 + extra.length + values.length * bytes));
  const text = (at: number, letters: string) =>
    [...letters].forEach((letter, index) => view.setUint8(at + index, letter.charCodeAt(0)));
  text(0, 'RIFF');
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, format, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, RATE, true);
  view.setUint16(34, bits, true);
  text(36, extra);
  text(36 + extra.length, 'data');
  view.setUint32(40 + extra.length, values.length * bytes, true);
  values.forEach((value, index) => {
    const at = 44 + extra.length + index * bytes;
    if (format === 3) view.setFloat32(at, value, true);
    else view.setInt16(at, value * 0x8000, true);
  });
  return new Uint8Array(view.buffer);
}

describe('WAV files', () => {
  it('are read whatever they are written with', () => {
    expect(readWav(file(1, 16, 1, [0.5, -0.25]))).toEqual({
      sound: Float32Array.of(0.5, -0.25),
      rate: RATE,
    });
    expect(readWav(file(3, 32, 1, [0.5, -0.25])).sound).toEqual(Float32Array.of(0.5, -0.25));
    // Two channels become one.
    expect(readWav(file(1, 16, 2, [0.5, 0, -0.5, -0.5])).sound).toEqual(
      Float32Array.of(0.25, -0.5),
    );
    // Who has written it can say who they are, before the sound.
    expect(readWav(file(1, 16, 1, [0.5], 'LIST\u0002\0\0\0ab')).sound).toEqual(
      Float32Array.of(0.5),
    );
    // Written while it was being recorded: its length was not known.
    const live = file(1, 16, 1, [0.5, 0.5]);
    new DataView(live.buffer).setUint32(40, 0, true);
    expect(readWav(live).sound).toHaveLength(2);
    const own = readWav(wav([Float32Array.of(0.5, -0.5)], 8_000));
    expect(own.rate).toBe(8_000);
    expect(own.sound[1]).toBeCloseTo(-0.5, 3);
  });

  it('are refused when they are something else', () => {
    for (const wrong of [
      new Uint8Array(0),
      new TextEncoder().encode('<html>'.repeat(20)),
      file(1, 16, 1, [0.5]).subarray(0, 40),
      file(6, 16, 1, [0.5]),
      file(1, 16, 0, [0.5]),
      wav([Float32Array.of(0.5)], 1),
    ]) {
      expect(() => readWav(wrong)).toThrow('WAV');
    }
  });
});

describe('the rate of a sound', () => {
  const at = (rate: number, hz: number) =>
    Float32Array.from({ length: rate }, (_, index) => Math.sin((2 * Math.PI * hz * index) / rate));
  /** Far from the edges, where part of the sound is missing. */
  const inside = (sound: Float32Array) => sound.subarray(2_000, sound.length - 2_000);
  const loudness = (sound: Float32Array) =>
    Math.sqrt(sound.reduce((sum, value) => sum + value * value, 0) / sound.length);

  it.each([48_000, 44_100, 24_000, 8_000])('goes from %i to 16,000 without changes', (rate) => {
    const result = resample({ sound: at(rate, 1_000), rate }, RATE);
    expect(result).toHaveLength(RATE);
    const right = at(RATE, 1_000);
    const error = inside(result.map((value, index) => value - (right[index] as number)));
    expect(loudness(error)).toBeLessThan(0.01);
  });

  it('leaves out what the new one cannot hold, instead of making it another note', () => {
    const result = resample({ sound: at(48_000, 11_000), rate: 48_000 }, RATE);
    expect(loudness(inside(result))).toBeLessThan(0.005);
  });
});
