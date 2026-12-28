import { NATURAL_VOICES } from '@jarvis/types';
import { expect, it } from 'vitest';
import { FILES, parts, VoiceEngine, type Say } from '../src/engine.ts';
import { recipeOf } from '../src/recipes.ts';
import type { Runtime, Values } from '../src/runtime.ts';
import { levelled, wordsOf } from '../src/sound.ts';
import { HUM_PACE, humFiles } from '../src/testing/index.ts';

const RATE = 44_100;
const CHUNK = 512 * 6;

/** Models that write down what they are given. */
function fakeRuntime(answers: { seconds?: number; sound?: (length: number) => Float32Array } = {}) {
  const asked: { model: string; inputs: Record<string, Values> }[] = [];
  const names = ['duration', 'encoder', 'estimator', 'vocoder'];
  let opened = 0;
  let closed = 0;
  const runtime: Runtime = {
    open() {
      const model = names[opened] as string;
      opened += 1;
      return Promise.resolve({
        run(inputs) {
          asked.push({ model, inputs });
          const time = inputs.latent?.dims[2] ?? 0;
          const sound = answers.sound ?? ((length) => new Float32Array(length).fill(0.2));
          const [name, data] =
            model === 'duration'
              ? ['duration', Float32Array.of(answers.seconds ?? 1)]
              : model === 'encoder'
                ? ['text_emb', new Float32Array(4 * (inputs.text_ids?.data.length ?? 0))]
                : model === 'estimator'
                  ? ['denoised_latent', (inputs.noisy_latent?.data as Float32Array).slice()]
                  : ['wav_tts', sound(time * CHUNK)];
          return Promise.resolve({ [name]: { data, dims: [data.length] } });
        },
        close() {
          closed += 1;
          return Promise.resolve();
        },
      });
    },
  };
  const files = humFiles();
  return {
    asked,
    of: (model: string) => asked.filter((one) => one.model === model).map((one) => one.inputs),
    closed: () => closed,
    open: () => VoiceEngine.open(runtime, (name) => Promise.resolve(files.get(name) as Uint8Array)),
  };
}

const hello: Say = { text: 'Buongiorno', voice: 'm3', language: 'it', speed: 1 };
const lettersOf = ({ text_ids }: Record<string, Values>) =>
  String.fromCharCode(...Array.from(text_ids?.data as BigInt64Array, Number));
const secondsOf = (file: Uint8Array) => (file.length - 44) / 2 / RATE;

it('says the text with the voice, the language and the pace that are asked for', async () => {
  const { asked, of, open } = fakeRuntime();
  const engine = await open();
  await engine.say(hello);
  expect(asked.map(({ model }) => model)).toEqual([
    'duration',
    'encoder',
    ...Array<string>(5).fill('estimator'),
    'vocoder',
  ]);
  const [duration] = of('duration');
  expect(lettersOf(duration as Record<string, Values>)).toBe('<it>Buongiorno.</it>');
  // The third of the men is the eighth of ten: six numbers each, one after the other.
  expect(of('encoder')[0]?.style_ttl?.data).toEqual(Float32Array.of(42, 43, 44, 45, 46, 47));
  expect(duration?.style_dp?.data).toEqual(Float32Array.of(102, 103, 104, 105, 106, 107));
  expect(of('estimator').map(({ current_step }) => current_step?.data[0])).toEqual([0, 1, 2, 3, 4]);
  // One second, at the pace of its makers.
  expect(of('vocoder')[0]?.latent?.dims).toEqual([1, 144, Math.ceil(RATE / 1.05 / CHUNK)]);

  await engine.say({ ...hello, voice: 'f1', language: 'en', speed: 0.5 });
  expect(lettersOf(of('duration')[1] as Record<string, Values>)).toBe('<en>Buongiorno.</en>');
  expect(of('encoder')[1]?.style_ttl?.data).toEqual(Float32Array.of(0, 1, 2, 3, 4, 5));
  expect(of('vocoder')[1]?.latent?.dims[2]).toBe(Math.ceil((2 * RATE) / 1.05 / CHUNK));
});

it('makes the voice of JARVIS out of those of the others', async () => {
  const { of, open } = fakeRuntime();
  const engine = await open();
  const said = await engine.say({ ...hello, voice: 'jarvis' });
  const plain = await engine.say({ ...hello, voice: 'jarvis_plain' });
  // Their tables count upwards, so any blend of them does too: what matters is where it begins.
  const [first = 0, second = 0] = of('encoder')[0]?.style_ttl?.data as Float32Array;
  expect(first).toBeCloseTo(0.4 * 36 + 0.5 * 42 + 0.3 * 54 - 0.2 * 30, 3);
  expect(second).toBeCloseTo(first + 1, 3);
  expect(of('duration')[0]?.style_dp?.data[0]).toBeCloseTo((96 + 114) / 2, 3);
  expect(of('encoder')[1]?.style_ttl).toEqual(of('encoder')[0]?.style_ttl);
  // The echo is in the silence after the words: neither of the two takes longer.
  expect(said).toHaveLength(plain.length);
  expect(said).not.toEqual(plain);
});

it('keeps the shares of a voice to one whole person', () => {
  for (const voice of NATURAL_VOICES) {
    for (const blend of [recipeOf(voice).sound, recipeOf(voice).pace]) {
      const sum = Object.values(blend).reduce((total, share) => total + share, 0);
      expect(sum).toBeCloseTo(1, 6);
    }
  }
});

it('writes in words, and leaves out the characters that the voice does not know', async () => {
  const { of, open } = fakeRuntime();
  const engine = await open();
  await engine.say({ ...hello, text: 'È alle 9:30 — «puntuale», 漢字 disse…' });
  expect(lettersOf(of('duration')[0] as Record<string, Values>)).toBe(
    '<it>E alle nove e trenta - "puntuale",  disse...</it>',
  );
});

it('gives a sound that every phone plays, and stops where it is told', async () => {
  const { asked, open, closed } = fakeRuntime({ seconds: 2 });
  const engine = await open();
  const file = await engine.say(hello);
  expect(Buffer.from(file.subarray(0, 4)).toString()).toBe('RIFF');
  expect(new DataView(file.buffer).getUint32(24, true)).toBe(RATE);
  // The words, and the silence after a sentence.
  expect(secondsOf(file)).toBeCloseTo(2 / 1.05 + 0.28, 2);

  const connection = new AbortController();
  const before = asked.length;
  const speech = engine.say(hello, connection.signal);
  setTimeout(() => connection.abort(new Error('Enough')), 0);
  await expect(speech).rejects.toThrow('Enough');
  expect(asked.length - before).toBeLessThan(8);
  await engine.close();
  expect(closed()).toBe(4);
});

it('says a long text one part at a time', async () => {
  const { of, open } = fakeRuntime();
  const engine = await open();
  const sentence = 'Questa è una frase di prova che serve soltanto a riempire lo spazio, signore.';
  const file = await engine.say({ ...hello, text: Array<string>(7).fill(sentence).join(' ') });
  expect(of('duration')).toHaveLength(3);
  expect(secondsOf(file)).toBeCloseTo(3 * (1 / 1.05 + 0.28), 1);
});

it('stops where who reads would stop', () => {
  expect(parts('Certo. Lo faccio subito! Altro?', 20)).toEqual([
    'Certo.',
    'Lo faccio subito!',
    'Altro?',
  ]);
  expect(parts('Certo. Lo faccio subito!', 100)).toEqual(['Certo. Lo faccio subito!']);
  expect(parts('Prima il latte, poi il pane, e alla fine le uova', 30)).toEqual([
    'Prima il latte, poi il pane,',
    'e alla fine le uova',
  ]);
  expect(parts('unaparolasenzaspazi', 8)).toEqual(['unaparol', 'asenzasp', 'azi']);
  expect(parts('   ')).toEqual([]);
});

it('leaves out the silence around the words, and makes them all as loud', () => {
  const sound = (level: number) =>
    Float32Array.from({ length: 2 * RATE }, (_, index) =>
      index > RATE / 2 && index < RATE ? level * Math.sin(index / 20) : 0,
    );
  const trimmed = (values: Float32Array) => levelled(wordsOf(values, RATE), RATE);
  const [quiet, loud] = [trimmed(sound(0.1)), trimmed(sound(0.9))];
  const most = (values: Float32Array) => values.reduce((top, value) => Math.max(top, value), 0);
  expect(quiet.length / RATE).toBeCloseTo(0.5 + 0.03 + 0.09, 2);
  expect(most(quiet)).toBeCloseTo(most(loud), 2);
  expect(most(trimmed(sound(0.02)))).toBeCloseTo(0.08, 2);
  expect(trimmed(new Float32Array(1000))).toHaveLength(0);
  // A peak is rounded, never cut.
  const peak = sound(0.05);
  peak[RATE * 0.75] = 1;
  expect(most(trimmed(peak))).toBeLessThanOrEqual(1);
});

it('says how long the hum of the tests lasts', () => {
  expect(HUM_PACE).toBeGreaterThan(0);
  expect([...humFiles().keys()].sort()).toEqual(Object.values(FILES).sort());
});
