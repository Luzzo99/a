import type { Locale } from '@jarvis/types';
import { pause, type Runtime, type Session, type Values } from '../runtime.ts';
import { resample, type Recording } from '../wav.ts';
import { BANDS, featuresOf, RATE } from './features.ts';
import { sentenceIn } from './sentences.ts';

/** What the ears are made of: three models, and the pieces of words that they know. */
export const EAR_FILES = {
  encoder: 'encoder.int8.onnx',
  weights: 'encoder.int8.weights',
  decoder: 'decoder.int8.onnx',
  joiner: 'joiner.int8.onnx',
  pieces: 'tokens.txt',
} as const;
type Model = 'encoder' | 'decoder' | 'joiner';

/** Somebody who speaks, and the language they use with JARVIS. */
export interface Speech extends Recording {
  language: Locale;
}

/** Longer sounds are cut, where nobody speaks: more than this at once would be understood badly. */
const LONGEST_SECONDS = 20;
const SHORTEST_SECONDS = 12;
/** One moment of sound does not have more pieces of words than these. */
const MOST_PIECES = 10;
/** After this many moments who has asked can say that it is not needed any more. */
const BREATH = 16;
/** So many samples become one moment. */
const MOMENT = 1_280;
/** What lasts less is heard as an answer to JARVIS. */
const BRIEF_SECONDS = 2.25;
/** The silence before the sentence of JARVIS and after it, in seconds. */
const BEFORE_SENTENCE = 0.1;
const AFTER_SENTENCE = 0.3;
/** The noise of a quiet room, compared with a voice: nobody has ever heard a perfect silence. */
const HISS = 0.02;
/** What is heard from here on is of the person: a word is written when it ends, or a little earlier. */
const EARLIER = 0.05;
/** The memory of what has been said until now: two layers of numbers. */
const MEMORY = [2, 1, 640] as const;

const FRAME = RATE / 50;
/** Below this there is not even the noise of a room. */
const NOTHING = 1e-4;
/** How loud a voice should be, for who has to understand it. */
const LOUDNESS = 0.1;
const MOST_GAIN = 100;

const floats = (data: Float32Array, dims: readonly number[]): Values => ({ data, dims });
const whole = (value: number, dims: readonly number[]): Values => ({
  data: Int32Array.of(value),
  dims,
});

/** How loud each fiftieth of a second is. */
function levels(sound: Float32Array): Float32Array {
  return Float32Array.from({ length: Math.ceil(sound.length / FRAME) }, (_, index) => {
    const part = sound.subarray(index * FRAME, (index + 1) * FRAME);
    return Math.sqrt(part.reduce((sum, value) => sum + value * value, 0) / part.length);
  });
}

function loudnessOf(sound: Float32Array): number {
  const sorted = levels(sound).sort();
  // A blow on the table does not count.
  return sorted[Math.floor(sorted.length * 0.95)] ?? 0;
}

/** As loud as it has to be: the microphones of some phones are very quiet. Empty if there is nothing. */
export function audible(sound: Float32Array): Float32Array {
  const loud = loudnessOf(sound);
  if (loud < NOTHING) return new Float32Array(0);
  const gain = Math.min(MOST_GAIN, LOUDNESS / loud);
  return gain > 1 ? sound.map((value) => value * gain) : sound;
}

/** The parts of a long sound, cut in its quietest moments. */
export function cut(sound: Float32Array): Float32Array[] {
  const parts: Float32Array[] = [];
  let rest = sound;
  while (rest.length > LONGEST_SECONDS * RATE) {
    const first = SHORTEST_SECONDS * RATE;
    const found = levels(rest.subarray(first, LONGEST_SECONDS * RATE));
    /** A tenth of a second on each side: a consonant alone is quiet too. */
    const around = (index: number) =>
      found.subarray(Math.max(0, index - 5), index + 6).reduce((sum, value) => sum + value, 0);
    let quietest = 5;
    for (let index = 6; index < found.length - 5; index += 1) {
      if (around(index) < around(quietest)) quietest = index;
    }
    const end = first + quietest * FRAME;
    parts.push(rest.subarray(0, end));
    rest = rest.subarray(end);
  }
  return [...parts, rest];
}

/**
 * The same sound after a sentence of JARVIS, as if it were an answer to it, and where it begins. A word
 * alone could be of any language, and a noise could be a word: after somebody who speaks the model
 * knows both the language and what a voice is.
 */
function answering(sound: Float32Array, language: Locale): [all: Float32Array, begins: number] {
  const sentence = sentenceIn(language);
  const loud = loudnessOf(sound);
  const gain = loud / loudnessOf(sentence);
  const start = Math.round(BEFORE_SENTENCE * RATE);
  const begins = start + sentence.length + Math.round(AFTER_SENTENCE * RATE);
  const all = new Float32Array(begins + sound.length);
  let seed = 7;
  for (let index = 0; index < begins; index += 1) {
    seed = (seed * 48_271) % 2_147_483_647;
    const hiss = HISS * ((seed / 2_147_483_647) * 2 - 1);
    all[index] = loud * hiss + gain * (sentence[index - start] ?? 0);
  }
  all.set(sound, begins);
  return [all, begins];
}

/**
 * What the languages of JARVIS are written with. The model knows many more of them: a word alone, like
 * "stop", could be of any, and would be written with the letters of Moscow.
 */
const OURS = /^[ -ÿŒœ▁€‘-”–—…]*$/;

/** The place of the highest number, from `from` to `to`. */
function highest(values: Float32Array, from: number, to: number): number {
  let best = from;
  for (let index = from + 1; index < to; index += 1) {
    if ((values[index] as number) > (values[best] as number)) best = index;
  }
  return best;
}

/** Turns the sound of somebody who speaks into what they say. One recording at a time. */
export class EarEngine {
  private readonly models: Record<Model, Session>;
  /** The last one is nothing: the moment has no other pieces. */
  private readonly pieces: readonly string[];
  private readonly foreign: readonly number[];

  private constructor(models: Record<Model, Session>, pieces: string) {
    this.models = models;
    this.pieces = pieces
      .trimEnd()
      .split('\n')
      .map((line) => line.slice(0, line.lastIndexOf(' ')));
    this.foreign = this.pieces.flatMap((piece, index) => (OURS.test(piece) ? [] : index));
  }

  static async open(
    runtime: Runtime,
    read: (file: string) => Promise<Uint8Array>,
  ): Promise<EarEngine> {
    const { encoder, weights, decoder, joiner, pieces } = EAR_FILES;
    const models = {
      encoder: await runtime.open(await read(encoder), {
        name: weights,
        data: await read(weights),
      }),
      decoder: await runtime.open(await read(decoder)),
      joiner: await runtime.open(await read(joiner)),
    };
    return new EarEngine(models, new TextDecoder().decode(await read(pieces)));
  }

  async close(): Promise<void> {
    for (const model of Object.values(this.models)) await model.close();
  }

  /** What is said in a recording: nothing, if nobody speaks. In between it looks at `signal`. */
  async hear({ language, ...recording }: Speech, signal?: AbortSignal): Promise<string> {
    const sound = audible(resample(recording, RATE));
    if (sound.length === 0) return '';
    if (sound.length <= BRIEF_SECONDS * RATE) {
      const text = await this.understand(...answering(sound, language), signal);
      // The sentence of JARVIS ends when somebody else speaks: its full stop comes with their first word.
      return text.replace(/^[.,;:!?…]+ *(.?)/u, (_, letter: string) => letter.toUpperCase());
    }
    // What is longer says by itself which language it is, and it may be another one.
    const said: string[] = [];
    for (const part of cut(sound)) said.push(await this.understand(part, 0, signal));
    return said.filter(Boolean).join(' ');
  }

  private async run(
    model: Model,
    inputs: Record<string, Values>,
    ...outputs: string[]
  ): Promise<Values[]> {
    const results = await this.models[model].run(inputs);
    return outputs.map((name) => {
      const result = results[name];
      if (!result) throw new Error(`The model ${model} does not give ${name}`);
      return result;
    });
  }

  /** The words of a sound, from the point where the person begins to speak. */
  private async understand(
    sound: Float32Array,
    begins: number,
    signal?: AbortSignal,
  ): Promise<string> {
    const next = async () => {
      await pause();
      signal?.throwIfAborted();
    };
    await next();
    const first = Math.floor((begins - EARLIER * RATE) / MOMENT);
    const { data, moments, whole: heard } = featuresOf(sound);
    const [encoded, lengths] = (await this.run(
      'encoder',
      {
        audio_signal: floats(data, [1, BANDS, moments]),
        length: { data: BigInt64Array.of(BigInt(heard)), dims: [1] },
      },
      'outputs',
      'encoded_lengths',
    )) as [Values, Values];
    const [, width = 0, time = 0] = encoded.dims;
    const end = Math.min(time, Number(lengths.data[0]));

    const nothing = this.pieces.length - 1;
    /** After a piece: what may follow, and the memory with it. */
    const after = (piece: number, memory: readonly [Values, Values]) =>
      this.run(
        'decoder',
        {
          targets: whole(piece, [1, 1]),
          target_length: whole(1, [1]),
          'states.1': memory[0],
          'onnx::Slice_3': memory[1],
        },
        'outputs',
        'states',
        '162',
      ) as Promise<[Values, Values, Values]>;
    const empty = floats(new Float32Array(MEMORY[0] * MEMORY[2]), MEMORY);
    let [expected, ...memory] = await after(nothing, [empty, empty]);
    let text = '';
    let here = 0;
    let breath = BREATH;
    for (let at = 0; at < end;) {
      if (at >= breath) {
        breath = at + BREATH;
        await next();
      }
      const moment = Float32Array.from(
        { length: width },
        (_, index) => (encoded.data as Float32Array)[index * time + at] as number,
      );
      const [scores] = (await this.run(
        'joiner',
        { encoder_outputs: floats(moment, [1, width, 1]), decoder_outputs: expected },
        'outputs',
      )) as [Values];
      const choices = scores.data as Float32Array;
      for (const index of this.foreign) choices[index] = -Infinity;
      const piece = highest(choices, 0, nothing + 1);
      // After the pieces, how many moments each choice jumps over.
      let jump = highest(choices, nothing + 1, choices.length) - nothing - 1;
      if (piece !== nothing) {
        const word = this.pieces[piece] as string;
        // Some are about the sound, and are not to be read.
        if (at >= first && !/^<.*>$/.test(word)) text += word;
        [expected, ...memory] = await after(piece, memory);
        here += 1;
      }
      if (jump === 0 && (piece === nothing || here >= MOST_PIECES)) jump = 1;
      if (jump > 0) here = 0;
      at += jump;
    }
    return text.replaceAll('▁', ' ').trim();
  }
}
