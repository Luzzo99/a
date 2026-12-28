const BLOCK = 512;

export interface PackedFile {
  name: string;
  data: Uint8Array;
}

/** The files of a tar archive that are asked for, one at a time. The others are jumped over. */
export function* files(
  pieces: Iterable<Uint8Array>,
  isWanted: (name: string) => boolean,
): Generator<PackedFile, void> {
  const source = pieces[Symbol.iterator]();
  let piece = new Uint8Array(0);
  /** Copies the next bytes into `target`, or throws them away. False when there are no more. */
  const take = (size: number, target?: Uint8Array): boolean => {
    for (let taken = 0; taken < size;) {
      while (piece.length === 0) {
        const next = source.next();
        if (next.done) return false;
        piece = next.value as Uint8Array<ArrayBuffer>;
      }
      const part = piece.subarray(0, size - taken);
      target?.set(part, taken);
      taken += part.length;
      piece = piece.subarray(part.length);
    }
    return true;
  };
  const header = new Uint8Array(BLOCK);
  const text = (from: number, length: number) =>
    String.fromCharCode(...header.subarray(from, from + length)).replace(/\0.*$/s, '');
  while (take(BLOCK, header) && header.some((byte) => byte !== 0)) {
    const name = text(0, 100);
    const size = parseInt(text(124, 12), 8);
    const isFile = ['0', ''].includes(text(156, 1));
    if (Number.isNaN(size)) throw new Error('This tar archive is damaged');
    const data = isFile && isWanted(name) ? new Uint8Array(size) : undefined;
    if (!take(size, data) || !take((BLOCK - (size % BLOCK)) % BLOCK)) {
      throw new Error('This tar archive ends too early');
    }
    if (data) yield { name, data };
  }
}
