const BLOCK = 512;

export interface PackedFile {
  name: string;
  size: number;
  /** What it contains, to be read before going on to the next one. What is not read is jumped over. */
  pieces: Iterable<Uint8Array>;
}

/** The files of a tar archive, one at a time, without ever keeping a whole one. */
export function* packedFiles(archive: Iterable<Uint8Array>): Generator<PackedFile, void> {
  const source = archive[Symbol.iterator]();
  let piece = new Uint8Array(0);
  /** Up to `size` of the bytes that come next. None when there are no more. */
  const next = (size: number): Uint8Array => {
    while (piece.length === 0) {
      const more = source.next();
      if (more.done) return piece;
      piece = more.value as Uint8Array<ArrayBuffer>;
    }
    const part = piece.subarray(0, size);
    piece = piece.subarray(part.length);
    return part;
  };
  const header = new Uint8Array(BLOCK);
  const readHeader = (): boolean => {
    for (let read = 0; read < BLOCK;) {
      const part = next(BLOCK - read);
      if (part.length === 0) return false;
      header.set(part, read);
      read += part.length;
    }
    return header.some((byte) => byte !== 0);
  };
  const text = (from: number, length: number) =>
    String.fromCharCode(...header.subarray(from, from + length)).replace(/\0.*$/s, '');

  while (readHeader()) {
    const size = parseInt(text(124, 12), 8);
    if (Number.isNaN(size)) throw new Error('This tar archive is damaged');
    let left = size;
    const take = (most: number): Uint8Array => {
      const part = next(most);
      if (part.length === 0) throw new Error('This tar archive ends too early');
      return part;
    };
    const pieces = {
      *[Symbol.iterator]() {
        while (left > 0) {
          const part = take(left);
          left -= part.length;
          yield part;
        }
      },
    };
    if (['0', ''].includes(text(156, 1))) yield { name: text(0, 100), size, pieces };
    // What was not read, and what fills the last block.
    left += (BLOCK - (size % BLOCK)) % BLOCK;
    while (left > 0) left -= take(left).length;
  }
}

/** All of a file together. */
export function whole({ size, pieces }: Pick<PackedFile, 'size' | 'pieces'>): Uint8Array {
  const data = new Uint8Array(size);
  let at = 0;
  for (const piece of pieces) {
    data.set(piece, at);
    at += piece.length;
  }
  return data;
}
