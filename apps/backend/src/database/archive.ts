import { mkdir, open } from 'node:fs/promises';
import { join } from 'node:path';
import type { SnapshotEntry } from './embedded';

/** The files of a copy, one after the other in one file: the format is the one of `tar`. */
const BLOCK = 512;
const FILE = '0';
const FOLDER = '5';
/** Where each piece of information is, in the block before every file. */
const AT = {
  name: 0,
  mode: 100,
  owner: 108,
  group: 116,
  size: 124,
  time: 136,
  sum: 148,
  type: 156,
};
const LONGEST_NAME = 100;

const octal = (value: number, digits: number) => `${value.toString(8).padStart(digits, '0')}\0`;
const padding = (size: number) => (BLOCK - (size % BLOCK)) % BLOCK;

/** The sum of the bytes of a block, with spaces where the sum itself is written. */
function sumOf(block: Buffer): number {
  return block.reduce(
    (sum, byte, index) => sum + (index >= AT.sum && index < AT.type ? 0x20 : byte),
    0,
  );
}

function header({ name, content }: SnapshotEntry, when: Date): Buffer {
  if (name.length > LONGEST_NAME) throw new Error(`Name too long for an archive: ${name}`);
  const block = Buffer.alloc(BLOCK);
  block.write(name, AT.name);
  block.write(octal(content ? 0o600 : 0o700, 7), AT.mode);
  block.write(octal(0, 7), AT.owner);
  block.write(octal(0, 7), AT.group);
  block.write(octal(content?.size ?? 0, 11), AT.size);
  block.write(octal(Math.floor(when.getTime() / 1000), 11), AT.time);
  block.write(content ? FILE : FOLDER, AT.type);
  block.write('ustar\0' + '00', 257);
  block.write(`${octal(sumOf(block), 6)} `, AT.sum);
  return block;
}

export async function* pack(
  entries: AsyncIterable<SnapshotEntry>,
  when: Date,
): AsyncGenerator<Buffer> {
  for await (const entry of entries) {
    yield header(entry, when);
    if (!entry.content) continue;
    yield* entry.content.data;
    yield Buffer.alloc(padding(entry.content.size));
  }
  yield Buffer.alloc(2 * BLOCK);
}

/** Reads as many bytes as it is asked for, from pieces of any length. */
class Reader {
  private left: Buffer = Buffer.alloc(0);
  private readonly source: AsyncIterator<Buffer>;

  constructor(source: AsyncIterable<Buffer>) {
    this.source = source[Symbol.asyncIterator]();
  }

  /** Null at the end. */
  private async piece(most: number): Promise<Buffer | null> {
    while (this.left.length === 0) {
      const next = await this.source.next();
      if (next.done) return null;
      this.left = next.value;
    }
    const piece = this.left.subarray(0, most);
    this.left = this.left.subarray(piece.length);
    return piece;
  }

  async *bytes(count: number): AsyncGenerator<Buffer> {
    for (let left = count; left > 0;) {
      const piece = await this.piece(left);
      if (!piece) throw new Error('The archive ends too early');
      left -= piece.length;
      yield piece;
    }
  }

  async block(): Promise<Buffer> {
    const pieces: Buffer[] = [];
    for await (const piece of this.bytes(BLOCK)) pieces.push(piece);
    return Buffer.concat(pieces);
  }

  /** Whoever unzips tells only at the end whether everything was right. */
  async finish(): Promise<void> {
    while (await this.piece(BLOCK));
  }
}

/** The names that PostgreSQL gives: nothing that could lead out of the folder. */
const SAFE_NAME = /^\w[\w.-]*(?:\/\w[\w.-]*)*$/;

/** Writes the files of an archive in a new folder. */
export async function unpack(source: AsyncIterable<Buffer>, folder: string): Promise<void> {
  const reader = new Reader(source);
  const text = (block: Buffer, from: number, length: number) =>
    block.toString('latin1', from, from + length).replace(/[\0 ][^]*$/, '');
  await mkdir(folder, { recursive: true, mode: 0o700 });
  for (;;) {
    const block = await reader.block();
    if (block.every((byte) => byte === 0)) break;
    const [name, type] = [text(block, AT.name, LONGEST_NAME), text(block, AT.type, 1)];
    const [size, sum] = [text(block, AT.size, 12), text(block, AT.sum, 8)].map((digits) =>
      parseInt(digits, 8),
    );
    if (sum !== sumOf(block) || !SAFE_NAME.test(name) || size === undefined || Number.isNaN(size)) {
      throw new Error('This archive is damaged, or is not a copy of a database');
    }
    if (type === FOLDER) {
      await mkdir(join(folder, name), { recursive: true, mode: 0o700 });
      continue;
    }
    if (type !== FILE) throw new Error('This archive contains something that is not a file');
    const file = await open(join(folder, name), 'wx', 0o600);
    try {
      for await (const piece of reader.bytes(size)) await file.write(piece);
    } finally {
      await file.close();
    }
    for await (const _ of reader.bytes(padding(size)));
  }
  await reader.finish();
}
