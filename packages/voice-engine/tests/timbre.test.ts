import { expect, it } from 'vitest';
import { electronic } from '../src/timbre.ts';

const RATE = 44_100;
const seconds = (count: number) => Math.round(count * RATE);
const tone = (hertz: number, length = RATE) =>
  Float32Array.from({ length }, (_, index) => 0.2 * Math.sin((2 * Math.PI * hertz * index) / RATE));
/** How loud it is, on average, from one moment to another. */
function loud(sound: Float32Array, from = 0.2, to = 1): number {
  const part = sound.subarray(seconds(from), seconds(to));
  return Math.sqrt(part.reduce((sum, value) => sum + value * value, 0) / part.length);
}

it('puts another voice right behind the first one, and a small room around them', () => {
  const click = new Float32Array(RATE);
  click[0] = 1;
  const result = electronic(click, RATE).map(Math.abs);
  const near = (moment: number) =>
    result
      .subarray(seconds(moment - 0.0005), seconds(moment + 0.0005))
      .reduce((a, b) => Math.max(a, b));
  const second = near(0.011);
  expect(second).toBeGreaterThan(0.2);
  expect(second).toBeLessThan(0.6 * (result[0] ?? 0));
  for (const echo of [0.019, 0.029, 0.041, 0.053]) {
    expect(near(echo)).toBeGreaterThan(0.01);
    expect(near(echo)).toBeLessThan(second / 2);
  }
  // It is over well before the sentence that follows.
  expect(result.subarray(seconds(0.08)).every((value) => value < 1e-3)).toBe(true);
});

it('is never quite still', () => {
  const sound = electronic(tone(500, 3 * RATE), RATE);
  const levels = Array.from({ length: 25 }, (_, index) =>
    loud(sound, index / 10, index / 10 + 0.1),
  );
  expect(Math.max(...levels.slice(1)) / Math.min(...levels.slice(1))).toBeGreaterThan(1.2);
});

it('takes away the rumble, and makes the consonants a little clearer', () => {
  const change = (hertz: number) => {
    // The second voice is louder or softer from one note to the next: here they are all together.
    const notes = Array.from({ length: 24 }, (_, index) => hertz * (1 + index / 200));
    const total = (sounds: Float32Array[]) =>
      Math.hypot(...sounds.map((sound) => loud(sound, 0.2, 1)));
    const before = notes.map((note) => tone(note));
    return total(before.map((sound) => electronic(sound, RATE))) / total(before);
  };
  expect(change(20)).toBeLessThan(0.2);
  const middle = change(600);
  expect(middle).toBeGreaterThan(0.8);
  expect(middle).toBeLessThan(1.3);
  expect(change(3000) / middle).toBeGreaterThan(1.2);
});

it('says nothing where there is nothing', () => {
  expect(electronic(new Float32Array(1000), RATE).every((value) => value === 0)).toBe(true);
  expect(electronic(new Float32Array(0), RATE)).toHaveLength(0);
});
