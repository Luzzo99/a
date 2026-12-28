/** The format of the files of ONNX: numbered fields, one after the other. Here is what it takes. */
export interface Field {
  number: number;
  /** A number, or the bytes of a text, of a table or of something with fields of its own. */
  value: number | Uint8Array;
  /** The whole field, to be copied as it is. */
  raw: Uint8Array;
}

const VARINT = 0;
const FIXED_64 = 1;
const BYTES = 2;
const FIXED_32 = 5;

export function* fields(message: Uint8Array): Generator<Field, void> {
  let at = 0;
  const varint = (): number => {
    let value = 0;
    for (let factor = 1; ; factor *= 128) {
      const byte = message[at];
      if (byte === undefined) throw new Error('This model is damaged');
      at += 1;
      value += (byte & 0x7f) * factor;
      if (byte < 0x80) return value;
    }
  };
  while (at < message.length) {
    const start = at;
    const tag = varint();
    const type = tag % 8;
    let value: Field['value'];
    if (type === VARINT) value = varint();
    else {
      const size = type === BYTES ? varint() : type === FIXED_64 ? 8 : type === FIXED_32 ? 4 : NaN;
      if (Number.isNaN(size) || at + size > message.length)
        throw new Error('This model is damaged');
      value = message.subarray(at, at + size);
      at += size;
    }
    yield { number: Math.floor(tag / 8), value, raw: message.subarray(start, at) };
  }
}

export function join(parts: readonly Uint8Array[]): Uint8Array {
  const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
}

function varint(value: number): number[] {
  const bytes: number[] = [];
  let rest = value;
  while (rest >= 128) {
    bytes.push((rest % 128) + 128);
    rest = Math.floor(rest / 128);
  }
  return [...bytes, rest];
}

/** One field: a number, a text, some bytes, or something with fields of its own. */
export function field(number: number, value: number | string | Uint8Array): Uint8Array {
  if (typeof value === 'number') return Uint8Array.from([...varint(number * 8), ...varint(value)]);
  const content = typeof value === 'string' ? new TextEncoder().encode(value) : value;
  return join([
    Uint8Array.from([...varint(number * 8 + BYTES), ...varint(content.length)]),
    content,
  ]);
}

export const textOf = (value: Field['value'] | undefined): string =>
  value instanceof Uint8Array ? new TextDecoder().decode(value) : '';
