/** What the model was taught with: these numbers are not to be chosen. */
export const RATE = 16_000;
export const BANDS = 128;
const HOP = 160;
const WINDOW = 400;
const SIZE = 512;
const EMPHASIS = 0.97;
const FLOOR = 2 ** -24;

/** Hann's, in the middle of what the transform looks at. */
const window = Float64Array.from({ length: SIZE }, (_, index) => {
  const place = index - (SIZE - WINDOW) / 2;
  if (place < 0 || place >= WINDOW) return 0;
  return 0.5 - 0.5 * Math.cos((2 * Math.PI * place) / (WINDOW - 1));
});

/** The scale of Slaney: as people hear the notes, straight up to 1,000 Hz and then ever wider. */
const BEND_HZ = 1_000;
const STEP_HZ = 200 / 3;
const BEND = BEND_HZ / STEP_HZ;
const CURVE = Math.log(6.4) / 27;
const toMel = (hz: number) => (hz < BEND_HZ ? hz / STEP_HZ : BEND + Math.log(hz / BEND_HZ) / CURVE);
const toHz = (mel: number) =>
  mel < BEND ? mel * STEP_HZ : BEND_HZ * Math.exp((mel - BEND) * CURVE);

/** In the middle of which band a note is. */
export const bandOf = (hz: number) => Math.round((toMel(hz) / toMel(RATE / 2)) * (BANDS + 1)) - 1;

/** Which frequencies are in each band, and how much. */
const bands = Array.from({ length: BANDS }, (_, band) => {
  const [low, middle, high] = [0, 1, 2].map((edge) =>
    toHz((toMel(RATE / 2) * (band + edge)) / (BANDS + 1)),
  ) as [number, number, number];
  const all = Array.from({ length: SIZE / 2 + 1 }, (__, index) => {
    const hz = (index * RATE) / SIZE;
    const share = Math.min((hz - low) / (middle - low), (high - hz) / (high - middle));
    return Math.max(0, share) * (2 / (high - low));
  });
  const from = Math.max(
    0,
    all.findIndex((share) => share > 0),
  );
  return { from, shares: Float64Array.from(all.slice(from).filter((share) => share > 0)) };
});

const waves = Array.from({ length: SIZE / 2 }, (_, index) => {
  const angle = (-2 * Math.PI * index) / SIZE;
  return [Math.cos(angle), Math.sin(angle)] as const;
});

/** The fast Fourier transform, in place. */
function transform(real: Float64Array, imaginary: Float64Array): void {
  const swap = (values: Float64Array, a: number, b: number) => {
    const value = values[a] as number;
    values[a] = values[b] as number;
    values[b] = value;
  };
  for (let index = 1, other = 0; index < SIZE; index += 1) {
    let bit = SIZE >> 1;
    for (; other & bit; bit >>= 1) other ^= bit;
    other ^= bit;
    if (index < other) {
      swap(real, index, other);
      swap(imaginary, index, other);
    }
  }
  for (let size = 2; size <= SIZE; size *= 2) {
    const half = size / 2;
    for (let turn = 0; turn < half; turn += 1) {
      const [cosine, sine] = waves[(turn * SIZE) / size] as readonly [number, number];
      for (let a = turn; a < SIZE; a += size) {
        const b = a + half;
        const [x, y] = [real[b] as number, imaginary[b] as number];
        const turned = x * cosine - y * sine;
        const other = x * sine + y * cosine;
        real[b] = (real[a] as number) - turned;
        imaginary[b] = (imaginary[a] as number) - other;
        real[a] = (real[a] as number) + turned;
        imaginary[a] = (imaginary[a] as number) + other;
      }
    }
  }
}

/** A sound as the model sees it: how loud each band is, a hundred times a second. */
export interface Features {
  /** One band after the other. */
  data: Float32Array;
  /** Moments there are, and those that are not only the end of the last one. */
  moments: number;
  whole: number;
}

export function featuresOf(sound: Float32Array): Features {
  const moments = 1 + Math.floor(sound.length / HOP);
  const whole = Math.max(1, Math.floor(sound.length / HOP));
  const data = new Float32Array(BANDS * moments);
  const real = new Float64Array(SIZE);
  const imaginary = new Float64Array(SIZE);
  for (let moment = 0; moment < moments; moment += 1) {
    const start = moment * HOP - SIZE / 2;
    for (let index = 0; index < SIZE; index += 1) {
      const value = sound[start + index] ?? 0;
      real[index] =
        (value - EMPHASIS * (sound[start + index - 1] ?? 0)) * (window[index] as number);
    }
    // After the end there is silence, and no jump towards it.
    if (start + SIZE > sound.length) real.fill(0, sound.length - start);
    imaginary.fill(0);
    transform(real, imaginary);
    bands.forEach(({ from, shares }, band) => {
      let energy = 0;
      for (let index = 0; index < shares.length; index += 1) {
        const [x, y] = [real[from + index] as number, imaginary[from + index] as number];
        energy += (shares[index] as number) * (x * x + y * y);
      }
      data[band * moments + moment] = Math.log(energy + FLOOR);
    });
  }
  for (let band = 0; band < BANDS; band += 1) {
    const row = data.subarray(band * moments, (band + 1) * moments);
    const heard = row.subarray(0, whole);
    const mean = heard.reduce((sum, value) => sum + value, 0) / whole;
    const spread = heard.reduce((sum, value) => sum + (value - mean) ** 2, 0);
    const deviation = Math.sqrt(spread / Math.max(1, whole - 1)) + 1e-5;
    heard.forEach((value, index) => {
      heard[index] = (value - mean) / deviation;
    });
    row.fill(0, whole);
  }
  return { data, moments, whole };
}
