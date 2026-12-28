/** What is louder than this is somebody speaking, not the silence around. */
const SILENCE = 0.008;
/** Kept around the words, so that none begins or ends too sharply. */
const BEFORE_SECONDS = 0.03;
const AFTER_SECONDS = 0.09;
/** How loud a voice is, on average: phones have small loudspeakers. */
const LOUDNESS = 0.126;
const MOST_GAIN = 4;
/** From here up the peaks are rounded, or they would be cut. */
const ROOM = 0.7;
const FRAME_SECONDS = 0.02;

/** The average loudness of the moments in which somebody speaks. */
function loudness(sound: Float32Array, rate: number): number {
  const frame = Math.max(1, Math.round(FRAME_SECONDS * rate));
  let sum = 0;
  let count = 0;
  for (let start = 0; start < sound.length; start += frame) {
    const part = sound.subarray(start, start + frame);
    const energy = part.reduce((total, value) => total + value * value, 0) / part.length;
    if (energy < SILENCE * SILENCE) continue;
    sum += energy;
    count += 1;
  }
  return count > 0 ? Math.sqrt(sum / count) : 0;
}

/**
 * The words alone. The models leave half a second of silence before and after: heard one after the
 * other, their sentences would be too far apart.
 */
export function wordsOf(sound: Float32Array, rate: number): Float32Array {
  const isLoud = (value: number) => Math.abs(value) > SILENCE;
  const first = sound.findIndex(isLoud);
  if (first < 0) return new Float32Array(0);
  const start = Math.max(0, first - Math.round(BEFORE_SECONDS * rate));
  const end = Math.min(
    sound.length,
    sound.findLastIndex(isLoud) + Math.round(AFTER_SECONDS * rate),
  );
  return sound.slice(start, end);
}

/** As loud as every other text. */
export function levelled(sound: Float32Array, rate: number): Float32Array {
  const gain = Math.min(MOST_GAIN, LOUDNESS / Math.max(loudness(sound, rate), 1e-4));
  return sound.map((value) => {
    const louder = Math.abs(value * gain);
    const kept =
      louder < ROOM ? louder : ROOM + (1 - ROOM) * Math.tanh((louder - ROOM) / (1 - ROOM));
    return Math.sign(value) * kept;
  });
}
