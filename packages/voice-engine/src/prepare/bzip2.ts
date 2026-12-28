/** Fills the buffer with the bytes that come next, and tells how many they are: none at the end. */
export type Source = (buffer: Uint8Array) => number;

const BLOCK = [0x314159, 0x265359] as const;
const END = [0x177245, 0x385090] as const;
/** The symbols are written fifty at a time, each group with the table that suits it. */
const GROUP = 50;
const LONGEST_CODE = 20;
const PIECE = 1 << 18;

const damaged = () => new Error('This is not a bzip2 file, or it is damaged');

/** Reads some bits at a time, the highest first. */
class Bits {
  private readonly source: Source;
  private readonly buffer = new Uint8Array(1 << 16);
  private length = 0;
  private position = 0;
  private bits = 0;
  private count = 0;

  constructor(source: Source) {
    this.source = source;
  }

  /** Up to 24 of them. */
  read(count: number): number {
    while (this.count < count) {
      if (this.position === this.length) {
        this.length = this.source(this.buffer);
        this.position = 0;
        if (this.length === 0) throw damaged();
      }
      this.bits = (this.bits << 8) | (this.buffer[this.position] as number);
      this.position += 1;
      this.count += 8;
    }
    this.count -= count;
    return (this.bits >>> this.count) & ((1 << count) - 1);
  }
}

/** The codes of one table: the most common symbols have the shortest ones. */
interface Codes {
  shortest: number;
  /** The last code of each length, and what to take away from a code to find its place. */
  last: Int32Array;
  before: Int32Array;
  symbols: Uint16Array;
}

function readCodes(bits: Bits, symbols: number): Codes {
  const lengths = new Uint8Array(symbols);
  let length = bits.read(5);
  for (let symbol = 0; symbol < symbols; symbol += 1) {
    while (bits.read(1) === 1) length += bits.read(1) === 0 ? 1 : -1;
    if (length < 1 || length > LONGEST_CODE) throw damaged();
    lengths[symbol] = length;
  }
  const codes: Codes = {
    shortest: Math.min(...lengths),
    last: new Int32Array(LONGEST_CODE + 2).fill(-1),
    before: new Int32Array(LONGEST_CODE + 2),
    symbols: new Uint16Array(symbols),
  };
  let code = 0;
  let place = 0;
  for (let size = 1; size <= LONGEST_CODE; size += 1) {
    codes.before[size] = code - place;
    for (let symbol = 0; symbol < symbols; symbol += 1) {
      if (lengths[symbol] !== size) continue;
      codes.symbols[place] = symbol;
      place += 1;
      code += 1;
    }
    codes.last[size] = code - 1;
    code <<= 1;
  }
  return codes;
}

/** Which bytes the block uses. */
function readAlphabet(bits: Bits): number[] {
  const rows = bits.read(16);
  const used: number[] = [];
  for (let row = 0; row < 16; row += 1) {
    if (!((rows >> (15 - row)) & 1)) continue;
    const columns = bits.read(16);
    for (let column = 0; column < 16; column += 1) {
      if ((columns >> (15 - column)) & 1) used.push(row * 16 + column);
    }
  }
  return used;
}

/** Which table each group of symbols has. */
function readSelectors(bits: Bits, tables: number): Uint8Array {
  const selectors = new Uint8Array(bits.read(15));
  const recent = Array.from({ length: tables }, (_, table) => table);
  for (let index = 0; index < selectors.length; index += 1) {
    let place = 0;
    while (bits.read(1) === 1) place += 1;
    const [table] = recent.splice(place, 1);
    if (table === undefined) throw damaged();
    recent.unshift(table);
    selectors[index] = table;
  }
  return selectors;
}

/** Fills `block` with its bytes, still in the order that packs them best. Returns how many. */
function readBlock(bits: Bits, block: Uint32Array, counts: Uint32Array): number {
  const alphabet = readAlphabet(bits);
  if (alphabet.length === 0) throw damaged();
  const recent = Uint8Array.from(alphabet);
  const symbols = alphabet.length + 2;
  const tables = bits.read(3);
  if (tables < 2 || tables > 6) throw damaged();
  const selectors = readSelectors(bits, tables);
  const codes = Array.from({ length: tables }, () => readCodes(bits, symbols));
  counts.fill(0);
  let size = 0;
  let run = 0;
  let weight = 1;
  for (const selector of selectors) {
    const { shortest, last, before, symbols: order } = codes[selector] as Codes;
    for (let turn = 0; turn < GROUP; turn += 1) {
      let length = shortest;
      let code = bits.read(length);
      while (code > (last[length] as number)) {
        length += 1;
        if (length > LONGEST_CODE) throw damaged();
        code = (code << 1) | bits.read(1);
      }
      const symbol = order[code - (before[length] as number)] as number;
      if (symbol < 2) {
        // How many times the last byte comes again, one figure at a time.
        run += weight << symbol;
        weight <<= 1;
        if (run > block.length) throw damaged();
        continue;
      }
      if (run > 0) {
        const byte = recent[0] as number;
        if (size + run > block.length) throw damaged();
        block.fill(byte, size, size + run);
        size += run;
        counts[byte] = (counts[byte] as number) + run;
        run = 0;
        weight = 1;
      }
      if (symbol === symbols - 1) return size;
      const byte = recent[symbol - 1] as number;
      recent.copyWithin(1, 0, symbol - 1);
      recent[0] = byte;
      if (size === block.length) throw damaged();
      block[size] = byte;
      size += 1;
      counts[byte] = (counts[byte] as number) + 1;
    }
  }
  throw damaged();
}

/** What a bzip2 file contains, a piece at a time. */
export function* unzip(source: Source): Generator<Uint8Array, void> {
  const bits = new Bits(source);
  if (bits.read(24) !== 0x425a68) throw damaged();
  const level = bits.read(8) - 0x30;
  if (level < 1 || level > 9) throw damaged();
  const block = new Uint32Array(level * 100_000);
  const counts = new Uint32Array(256);
  let piece = new Uint8Array(PIECE);
  let filled = 0;
  for (;;) {
    const magic = [bits.read(24), bits.read(24)];
    // The sums that follow say nothing new: who has the file knows already that it is the right one.
    bits.read(16);
    bits.read(16);
    if (magic[0] === END[0] && magic[1] === END[1]) break;
    if (magic[0] !== BLOCK[0] || magic[1] !== BLOCK[1] || bits.read(1) !== 0) throw damaged();
    const first = bits.read(24);
    const size = readBlock(bits, block, counts);
    if (first >= size) throw damaged();

    // Each byte knows its place in the sorted list, and with it which one comes after.
    let sum = 0;
    for (let byte = 0; byte < 256; byte += 1) {
      const count = counts[byte] as number;
      counts[byte] = sum;
      sum += count;
    }
    for (let index = 0; index < size; index += 1) {
      const byte = (block[index] as number) & 0xff;
      const place = counts[byte] as number;
      counts[byte] = place + 1;
      block[place] = ((block[place] as number) | (index << 8)) >>> 0;
    }
    let at = (block[first] as number) >>> 8;
    let previous = -1;
    let same = 0;
    for (let left = size; left > 0; left -= 1) {
      const entry = block[at] as number;
      const byte = entry & 0xff;
      at = entry >>> 8;
      // After four of the same, how many more there are.
      let times = 1;
      if (same === 4) {
        times = byte;
        same = 0;
      } else {
        same = byte === previous ? same + 1 : 1;
        previous = byte;
      }
      while (times > 0) {
        const room = Math.min(times, PIECE - filled);
        if (room === 1) piece[filled] = previous;
        else piece.fill(previous, filled, filled + room);
        filled += room;
        times -= room;
        if (filled === PIECE) {
          yield piece;
          piece = new Uint8Array(PIECE);
          filled = 0;
        }
      }
      if (same === 0) previous = -1;
    }
  }
  if (filled > 0) yield piece.subarray(0, filled);
}
