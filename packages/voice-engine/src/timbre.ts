import { louderAround, running, withoutLows, type Filter } from './filters.ts';

/** Below here a voice has only rumble. */
const LOWEST_HZ = 70;
/** Where the consonants are: small loudspeakers lose them. */
const CLEAR_HZ = 3000;
const CLEARER_DB = 3;
const CLEAR_WIDTH = 0.9;

/** The second voice: how far behind it is, how much that changes, how often, and how loud it is. */
const BEHIND_SECONDS = 0.011;
const SWAY_SECONDS = 0.0016;
const SWAYS_PER_SECOND = 0.4;
const SECOND_VOICE = 0.35;

/** What comes back from the walls, and when. One is turned over, one is not: they do not boom. */
const ECHOES = [
  { seconds: 0.019, level: -0.12 },
  { seconds: 0.029, level: 0.09 },
  { seconds: 0.041, level: -0.06 },
  { seconds: 0.053, level: 0.04 },
] as const;

const filtered = (sound: Float32Array, filter: Filter): Float32Array => sound.map(running(filter));

/**
 * The voice of a house more than of a person: behind the first one there is another, a hair late and
 * never quite still, and a small room around both. Little of each, so that every word is as clear as
 * it was. The echoes need some silence at the end.
 */
export function electronic(sound: Float32Array, rate: number): Float32Array {
  const clear = filtered(
    filtered(sound, withoutLows(LOWEST_HZ, rate)),
    louderAround(CLEAR_HZ, CLEARER_DB, CLEAR_WIDTH, rate),
  );
  const at = (index: number) => clear[index] ?? 0;
  const echoes = ECHOES.map(({ seconds, level }) => ({ late: Math.round(seconds * rate), level }));
  return clear.map((value, index) => {
    const sway = SWAY_SECONDS * Math.sin((2 * Math.PI * SWAYS_PER_SECOND * index) / rate);
    const place = index - (BEHIND_SECONDS + sway) * rate;
    const before = Math.floor(place);
    const second = at(before) + (place - before) * (at(before + 1) - at(before));
    return echoes.reduce(
      (total, { late, level }) => total + level * at(index - late),
      value + SECOND_VOICE * second,
    );
  });
}
