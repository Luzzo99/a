const HEADER = 44;
const BYTES = 2;

/** A file that every phone and every browser can play. */
export function wav(sounds: readonly Float32Array[], rate: number): Uint8Array<ArrayBuffer> {
  const samples = sounds.reduce((sum, sound) => sum + sound.length, 0);
  const file = new DataView(new ArrayBuffer(HEADER + samples * BYTES));
  const text = (at: number, word: string) => {
    for (let index = 0; index < word.length; index += 1) {
      file.setUint8(at + index, word.charCodeAt(index));
    }
  };
  text(0, 'RIFF');
  file.setUint32(4, HEADER - 8 + samples * BYTES, true);
  text(8, 'WAVEfmt ');
  file.setUint32(16, 16, true);
  file.setUint16(20, 1, true);
  file.setUint16(22, 1, true);
  file.setUint32(24, rate, true);
  file.setUint32(28, rate * BYTES, true);
  file.setUint16(32, BYTES, true);
  file.setUint16(34, 8 * BYTES, true);
  text(36, 'data');
  file.setUint32(40, samples * BYTES, true);
  let at = HEADER;
  for (const sound of sounds) {
    for (const value of sound) {
      file.setInt16(at, Math.round(Math.max(-1, Math.min(1, value)) * 0x7fff), true);
      at += BYTES;
    }
  }
  return new Uint8Array(file.buffer);
}

/** A sound with one channel, from -1 to 1. */
export interface Recording {
  sound: Float32Array;
  /** Samples a second. */
  rate: number;
}

const WHOLE = 1;
const FLOAT = 3;
/** The true format is written further on. */
const EXTENDED = 0xfffe;
/** Nobody records with other rates: they would be a way to ask for more memory than there is. */
const RATES = { from: 8_000, to: 192_000 };

/** What is in a WAV file. If there is more than one channel, their average. */
export function readWav(file: Uint8Array): Recording {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const wrong = () => new Error('This is not a WAV file that can be read');
  const word = (at: number) => String.fromCharCode(...file.subarray(at, at + 4));
  if (file.length < HEADER || word(0) !== 'RIFF' || word(8) !== 'WAVE') throw wrong();
  let format = 0;
  let channels = 0;
  let rate = 0;
  let bits = 0;
  for (let at = 12; at + 8 <= file.length;) {
    const name = word(at);
    const start = at + 8;
    // Who writes a file while it records does not know yet how long it will be.
    const size = Math.min(view.getUint32(at + 4, true) || Infinity, file.length - start);
    if (name === 'fmt ' && size >= 16) {
      format = view.getUint16(start, true);
      channels = view.getUint16(start + 2, true);
      rate = view.getUint32(start + 4, true);
      bits = view.getUint16(start + 14, true);
      if (format === EXTENDED && size >= 26) format = view.getUint16(start + 24, true);
    } else if (name === 'data') {
      const bytes = bits / 8;
      const isKnown = (format === WHOLE && bits === 16) || (format === FLOAT && bits === 32);
      if (!isKnown || channels < 1 || rate < RATES.from || rate > RATES.to) throw wrong();
      const read =
        format === FLOAT
          ? (place: number) => view.getFloat32(place, true)
          : (place: number) => view.getInt16(place, true) / 0x8000;
      const sound = new Float32Array(Math.floor(size / (bytes * channels)));
      let place = start;
      for (let index = 0; index < sound.length; index += 1) {
        let sum = 0;
        for (let channel = 0; channel < channels; channel += 1) {
          sum += read(place);
          place += bytes;
        }
        sound[index] = sum / channels;
      }
      return { sound, rate };
    }
    at = start + size + (size % 2);
  }
  throw wrong();
}

/** How many of its zeros the filter has on each side: more make it sharper, and slower. */
const ZEROS = 12;
/** In how many places the filter is computed between two samples. */
const STEPS = 256;
/** What is above half of the new rate has to go away, a little earlier. */
const KEPT = 0.92;

/** The same sound with another number of samples a second. */
export function resample({ sound, rate }: Recording, to: number): Float32Array {
  if (rate === to) return sound;
  const step = rate / to;
  const cut = Math.min(1, 1 / step) * KEPT;
  const reach = ZEROS / cut;
  const filter = Float32Array.from({ length: Math.ceil(reach * STEPS) + 1 }, (_, index) => {
    const x = (index / STEPS) * cut;
    if (x === 0) return cut;
    if (x >= ZEROS) return 0;
    // Hann's, so that it ends without a jump.
    const window = 0.5 + 0.5 * Math.cos((Math.PI * x) / ZEROS);
    return ((cut * Math.sin(Math.PI * x)) / (Math.PI * x)) * window;
  });
  const result = new Float32Array(Math.floor(sound.length / step));
  for (let index = 0; index < result.length; index += 1) {
    const at = index * step;
    const last = Math.min(sound.length - 1, Math.floor(at + reach));
    let sum = 0;
    for (let place = Math.max(0, Math.ceil(at - reach)); place <= last; place += 1) {
      sum +=
        (sound[place] as number) * (filter[Math.round(Math.abs(place - at) * STEPS)] as number);
    }
    result[index] = sum;
  }
  return result;
}
