import type { Locale, NaturalVoiceName } from '@jarvis/types';
import { PEOPLE, recipeOf, type Blend } from './recipes.ts';
import { levelled, wordsOf } from './sound.ts';
import { electronic } from './timbre.ts';
import { wav } from './wav.ts';
import { inWords } from './words/index.ts';

/** Numbers that a model takes, with their shape. */
export interface Values {
  data: Float32Array | BigInt64Array;
  dims: readonly number[];
}
/** One of the models, ready to work. */
export interface Session {
  run(inputs: Record<string, Values>): Promise<Record<string, Float32Array>>;
  close(): Promise<void>;
}
/** What runs the models: ONNX Runtime, that every computer starts in its own way. */
export interface Runtime {
  open(model: Uint8Array): Promise<Session>;
}

/** What the voice is made of: four models, one after the other, and what they were taught with. */
export const FILES = {
  duration: 'duration_predictor.int8.onnx',
  encoder: 'text_encoder.int8.onnx',
  estimator: 'vector_estimator.int8.onnx',
  vocoder: 'vocoder.int8.onnx',
  voices: 'voice.bin',
  characters: 'unicode_indexer.bin',
  settings: 'tts.json',
} as const;
const MODELS = ['duration', 'encoder', 'estimator', 'vocoder'] as const;

export interface Say {
  text: string;
  voice: NaturalVoiceName;
  language: Locale;
  /** 1 is the pace of who is not in a hurry. */
  speed: number;
}

/** The pace its makers suggest: without it, it is a little slow. */
const PACE = 1.05;
/** Fewer steps make noise, more take longer and are not heard. */
const STEPS = 5;
/** Longer texts lose some words: they are said one part at a time. */
const LONGEST = 240;
/** The silence after a sentence, and after what ends with a comma. */
const REST_SECONDS = 0.28;
const BREATH_SECONDS = 0.1;

interface Settings {
  ae: { sample_rate: number; base_chunk_size: number };
  ttl: { chunk_compress_factor: number; latent_dim: number };
}

/** The voice and the pace of ten people, each one a table of numbers. */
interface Table {
  values: Float32Array;
  dims: readonly [number, number, number];
}
function style({ values, dims: [, rows, columns] }: Table, blend: Blend): Values {
  const size = rows * columns;
  const data = new Float32Array(size);
  PEOPLE.forEach((person, index) => {
    const share = blend[person] ?? 0;
    if (share === 0) return;
    const table = values.subarray(index * size, (index + 1) * size);
    table.forEach((value, place) => {
      data[place] = (data[place] ?? 0) + share * value;
    });
  });
  return { data, dims: [1, rows, columns] };
}

function readVoices(file: Uint8Array): { sound: Table; pace: Table } {
  const DIMS = 6;
  const bytes = file.slice().buffer;
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = Array.from(
    new BigInt64Array(bytes, 0, DIMS),
    Number,
  );
  const values = new Float32Array(bytes, DIMS * 8);
  if (values.length !== a * b * c + d * e * f) throw new Error('The file of the voices is damaged');
  return {
    sound: { values: values.subarray(0, a * b * c), dims: [a, b, c] },
    pace: { values: values.subarray(a * b * c), dims: [d, e, f] },
  };
}

/** Lets what has arrived in the meantime be read: a model that works lets nothing else happen. */
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const ones = (length: number): Values => ({
  data: new Float32Array(length).fill(1),
  dims: [1, 1, length],
});
const one = (value: number): Values => ({ data: Float32Array.of(value), dims: [1] });

/** Where who reads would stop: at the end of a sentence or, in the long ones, at a comma. */
export function parts(text: string, longest = LONGEST): string[] {
  const found: string[] = [];
  const add = (sentence: string) => {
    const last = found.at(-1);
    if (last !== undefined && last.length + sentence.length < longest) {
      found[found.length - 1] = `${last} ${sentence}`;
    } else found.push(sentence);
  };
  for (const sentence of text.split(/(?<=[.!?…]["'”’»)]*)\s+/)) {
    let rest = sentence.trim();
    while (rest.length > longest) {
      const part = rest.slice(0, longest);
      const comma = Math.max(...[', ', '; ', ': ', ' - '].map((sign) => part.lastIndexOf(sign)));
      const space = part.lastIndexOf(' ');
      const end = comma > longest / 3 ? comma + 1 : space > 0 ? space : longest;
      add(rest.slice(0, end).trim());
      rest = rest.slice(end).trim();
    }
    if (rest) add(rest);
  }
  return found;
}

/** Turns a text into the sound of somebody who says it. One text at a time. */
export class VoiceEngine {
  private readonly models: Record<(typeof MODELS)[number], Session>;
  private readonly sound: Table;
  private readonly pace: Table;
  private readonly characters: Int32Array;
  private readonly settings: Settings;
  private readonly random: () => number;

  private constructor(
    models: Record<(typeof MODELS)[number], Session>,
    voices: Uint8Array,
    characters: Uint8Array,
    settings: Uint8Array,
    random: () => number,
  ) {
    this.models = models;
    ({ sound: this.sound, pace: this.pace } = readVoices(voices));
    this.characters = new Int32Array(characters.slice().buffer);
    this.settings = JSON.parse(new TextDecoder().decode(settings)) as Settings;
    this.random = random;
  }

  /** Reads one file at a time, so that no more than one of them is in memory twice. */
  static async open(
    runtime: Runtime,
    read: (file: string) => Promise<Uint8Array>,
    random: () => number = Math.random,
  ): Promise<VoiceEngine> {
    const models: Partial<Record<(typeof MODELS)[number], Session>> = {};
    for (const name of MODELS) models[name] = await runtime.open(await read(FILES[name]));
    return new VoiceEngine(
      models as Required<typeof models>,
      await read(FILES.voices),
      await read(FILES.characters),
      await read(FILES.settings),
      random,
    );
  }

  async close(): Promise<void> {
    for (const name of MODELS) await this.models[name].close();
  }

  /** A WAV file, with the silence that follows. Between one step and the next it looks at `signal`. */
  async say(input: Say, signal?: AbortSignal): Promise<Uint8Array> {
    const rate = this.settings.ae.sample_rate;
    const { isElectronic } = recipeOf(input.voice);
    const sounds: Float32Array[] = [];
    for (const part of parts(inWords(input.text, input.language))) {
      const silence = /[,;:]$/.test(part) ? BREATH_SECONDS : REST_SECONDS;
      const words = wordsOf(await this.sayPart(part, input, signal), rate);
      // What echoes does it in the silence, which stays as long as it was.
      const sound = new Float32Array(words.length + Math.round(silence * rate));
      sound.set(words);
      sounds.push(levelled(isElectronic ? electronic(sound, rate) : sound, rate));
    }
    return wav(sounds, rate);
  }

  /** The characters as the models know them, and in which language they are. */
  private read(text: string, language: Locale): BigInt64Array {
    let plain = text
      .normalize('NFKD')
      .replace(/[–—‑−]/g, '-')
      .replace(/[“”«»„]/g, '"')
      .replace(/[‘’´`]/g, "'")
      .replace(/…/g, '...')
      .replace(/\s+/g, ' ')
      .trim();
    if (!/[.!?;:,'")\]}]$/.test(plain)) plain += '.';
    const known: bigint[] = [];
    const all = `<${language}>${plain}</${language}>`;
    for (let index = 0; index < all.length; index += 1) {
      const character = this.characters[all.charCodeAt(index)] ?? -1;
      if (character >= 0) known.push(BigInt(character));
    }
    return BigInt64Array.from(known);
  }

  private async sayPart(
    text: string,
    { voice, language, speed }: Say,
    signal?: AbortSignal,
  ): Promise<Float32Array> {
    const { ae, ttl } = this.settings;
    const recipe = recipeOf(voice);
    const ids = this.read(text, language);
    const text_ids = { data: ids, dims: [1, ids.length] };
    const text_mask = ones(ids.length);
    const style_ttl = style(this.sound, recipe.sound);
    const next = async (model: (typeof MODELS)[number], inputs: Record<string, Values>) => {
      await pause();
      signal?.throwIfAborted();
      const [result] = Object.values(await this.models[model].run(inputs));
      if (!result) throw new Error(`The model ${model} gives nothing back`);
      return result;
    };

    const [seconds = 0] = await next('duration', {
      text_ids,
      style_dp: style(this.pace, recipe.pace),
      text_mask,
    });
    const samples = Math.floor((seconds / (speed * PACE)) * ae.sample_rate);
    const encoded = await next('encoder', { text_ids, style_ttl, text_mask });
    const text_emb = { data: encoded, dims: [1, encoded.length / ids.length, ids.length] };

    // It begins with noise, and at every step there is less of it.
    const width = ttl.latent_dim * ttl.chunk_compress_factor;
    const length = Math.max(
      1,
      Math.ceil(samples / (ae.base_chunk_size * ttl.chunk_compress_factor)),
    );
    const dims = [1, width, length];
    const latent_mask = ones(length);
    let latent = this.noise(width * length);
    for (let step = 0; step < STEPS; step += 1) {
      latent = await next('estimator', {
        noisy_latent: { data: latent, dims },
        text_emb,
        style_ttl,
        latent_mask,
        text_mask,
        current_step: one(step),
        total_step: one(STEPS),
      });
    }
    return (await next('vocoder', { latent: { data: latent, dims } })).subarray(0, samples);
  }

  private noise(length: number): Float32Array {
    const { random } = this;
    return Float32Array.from(
      { length },
      () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()),
    );
  }
}
