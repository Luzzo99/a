import * as ort from 'onnxruntime-web';
import { describe, expect, it } from 'vitest';
import { Attention } from '../src/ears/attention.ts';
import { EarEngine } from '../src/ears/engine.ts';
import { onnxRuntime } from '../src/onnx.ts';
import { earFiles, recordingOf } from '../src/testing/index.ts';

const RATE = 16_000;
const seconds = (count: number) => Math.round(count * RATE);

let seed = 11;
/** From -1 to 1, always the same ones. */
const chance = () => {
  seed = (seed * 48_271) % 2_147_483_647;
  return (seed / 2_147_483_647) * 2 - 1;
};
/** A room where nobody speaks: only its hiss, that of the recordings too. */
const room = (long: number, loud = 0.0085) =>
  Float32Array.from({ length: seconds(long) }, () => loud * chance());
const together = (...sounds: Float32Array[]) => {
  const all = new Float32Array(sounds.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const sound of sounds) {
    all.set(sound, at);
    at += sound.length;
  }
  return all;
};
const say = (...[words, how]: Parameters<typeof recordingOf>) =>
  recordingOf(words, { before: 0, after: 0, ...how }).sound;

/** When it said that somebody was speaking, from when to when. Zero if they have not stopped. */
function follow(sound: Float32Array, { rate = RATE, block = 320 } = {}) {
  const voices: { from: number; to: number }[] = [];
  let at = 0;
  const attention = new Attention(rate, (isSpeaking) => {
    const last = voices.at(-1);
    if (isSpeaking) voices.push({ from: at / rate, to: 0 });
    else if (last) last.to = at / rate;
  });
  for (; at < sound.length; at += block) attention.hear(sound.subarray(at, at + block));
  return { attention, voices };
}

describe('the attention of who listens', () => {
  it('tells when somebody begins to speak and when they have stopped', () => {
    const { attention, voices } = follow(
      together(room(1), say(['ciao', 'jarvis']), room(2), say(['stop']), room(1)),
    );
    expect(voices).toHaveLength(2);
    const [first, second] = voices as [(typeof voices)[0], (typeof voices)[0]];
    // Two words of a quarter of a second, with as much between them, which is not the end.
    expect(first.from).toBeGreaterThan(1);
    expect(first.from).toBeLessThan(1.15);
    expect(first.to).toBeGreaterThan(1.75 + 0.25);
    expect(first.to).toBeLessThan(1.75 + 0.4);
    expect(second.from).toBeGreaterThan(4);
    expect(attention.isVoice).toBe(false);
    expect(attention.level).toBe(0);
  });

  it('keeps every word, and not the long silences', async () => {
    const files = earFiles();
    const ears = await EarEngine.open(onnxRuntime(ort), (name) =>
      Promise.resolve(files.get(name) as Uint8Array),
    );
    const { attention } = follow(
      together(room(6), say(['domani', 'ciao']), room(6), say(['jarvis']), room(6)),
    );
    const said = attention.said;
    expect(said?.sound.length).toBeLessThan(seconds(3.5));
    expect(await ears.hear(said as NonNullable<typeof said>)).toBe('domani ciao jarvis');
    await ears.close();
  });

  it('does not take the noises of a house for a voice', () => {
    const hum = room(6).map((value, at) => value + 0.2 * Math.sin((2 * Math.PI * 100 * at) / RATE));
    expect(follow(hum).voices).toEqual([]);
    expect(follow(room(6, 0.2)).voices).toEqual([]);
    // A blow on the table.
    const blow = together(room(3), room(0.05, 0.8), room(3));
    expect(follow(blow).voices).toEqual([]);
    // The microphone was still off.
    const late = together(new Float32Array(seconds(0.507)), room(4, 0.05));
    expect(follow(late).voices).toEqual([]);
    expect(follow(late).attention.said).toBeNull();
  });

  it('sees at once the end of a sentence, also when the microphone has just begun to hear', () => {
    const off = new Float32Array(seconds(0.107));
    const now = together(room(0.4), say(['ciao']), room(3));
    const end = 0.4 + 0.25;
    const gains: [name: string, gain: (time: number) => number, after: number][] = [
      ['at once', () => 1, 0.4],
      ['little by little', (time) => Math.min(1, time / 0.6), 0.8],
      ['better and better', (time) => 0.25 + 0.75 * Math.min(1, time / 2), 0.8],
    ];
    for (const [name, gain, after] of gains) {
      const { voices } = follow(
        together(
          off,
          now.map((value, at) => value * gain(at / RATE)),
        ),
      );
      expect(voices, name).toHaveLength(1);
      expect((voices[0]?.to ?? 0) - 0.107 - end, name).toBeGreaterThan(0);
      expect((voices[0]?.to ?? 0) - 0.107 - end, name).toBeLessThan(after);
    }
  });

  it('gets used to a noise that goes on', () => {
    const { voices } = follow(together(room(3), room(12, 0.2)));
    expect(voices).toHaveLength(1);
    expect((voices[0]?.to ?? 0) - (voices[0]?.from ?? 0)).toBeLessThan(1);
    // And hears who speaks over it.
    const fan = room(1, 0.05);
    const over = say(['ciao', 'stop'], { loud: 0.9 }).map((value, at) => value + (fan[at] ?? 0));
    expect(follow(together(room(6, 0.05), over)).voices).toHaveLength(1);
  });

  it('hears who was already speaking, from their first word', () => {
    const { attention, voices } = follow(together(say(['ciao', 'jarvis', 'domani']), room(1)));
    expect(voices).toHaveLength(1);
    expect(attention.said?.sound.length).toBeGreaterThanOrEqual(seconds(1.5));
  });

  it('hears any microphone: quiet, with another rate, with other pieces of sound', () => {
    const quiet = together(room(1, 0.0001), say(['ciao'], { loud: 0.01 }), room(1, 0.0001));
    expect(follow(quiet).voices).toHaveLength(1);
    const { sound, rate } = recordingOf(['ciao', 'stop'], { rate: 48_000, before: 1, after: 1 });
    for (const block of [128, 4_800, 7]) {
      const { attention, voices } = follow(sound, { rate, block });
      expect(voices).toHaveLength(1);
      expect(attention.said?.rate).toBe(48_000);
    }
  });

  it('tells how loud a voice is', () => {
    const levelOf = (loud: number) => {
      const { attention } = follow(together(room(1), say(['ciao'], { loud }).subarray(0, 3_200)));
      return attention.level;
    };
    expect(levelOf(0.6)).toBeGreaterThan(levelOf(0.06));
    expect(levelOf(0.06)).toBeGreaterThan(0);
    expect(levelOf(0.6)).toBeLessThanOrEqual(1);
  });

  it('forgets what has been understood', () => {
    const { attention } = follow(together(room(1), say(['ciao', 'stop']), room(1)));
    const all = attention.said?.sound.length ?? 0;
    attention.forget(seconds(0.5));
    const rest = attention.said?.sound.length ?? 0;
    expect(all - rest).toBe(seconds(0.5));
    attention.forget();
    expect(attention.said).toBeNull();
    // What is said afterwards does not bring it back.
    for (const part of [room(0.5), say(['domani']), room(0.5)]) attention.hear(part);
    expect(attention.said?.sound.length).toBeLessThan(seconds(1.4));
  });

  it('leaves behind the end of a word that has been used, but not who goes on speaking', () => {
    const { attention, voices } = follow(together(room(3), say(['ciao']).subarray(0, 3_900)));
    expect(attention.isVoice).toBe(true);
    attention.forget();
    expect(attention.isVoice).toBe(false);
    attention.hear(room(1));
    expect(attention.said).toBeNull();
    expect(voices).toHaveLength(1);

    attention.hear(say(['stop', 'domani']));
    expect(voices).toHaveLength(2);
    attention.forget();
    attention.hear(say(['jarvis']));
    expect(voices).toHaveLength(3);
    expect(attention.said?.sound.length).toBeGreaterThan(seconds(0.45));
  });
});
