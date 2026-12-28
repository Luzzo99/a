/** The natural voice, kept by the browser in a place of its own: the data of the person come first. */

const NAME = 'jarvis-voice';
const TABLE = 'files';
/** How many times in a row the voice has started without getting to the end. */
const STARTS = 'starts';

const failureOf = (request: { error: DOMException | null }) =>
  request.error ?? new Error('The browser gave no reason');

async function transaction<T>(
  mode: IDBTransactionMode,
  work: (table: IDBObjectStore) => IDBRequest<T> | undefined,
): Promise<T | undefined> {
  // Opened every time: an iPhone can take the connection away from a page left behind for long.
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.addEventListener('upgradeneeded', () => request.result.createObjectStore(TABLE));
    request.addEventListener('success', () => resolve(request.result));
    request.addEventListener('error', () => reject(failureOf(request)));
  });
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const all = db.transaction(TABLE, mode);
      const request = work(all.objectStore(TABLE));
      all.addEventListener('complete', () => resolve(request?.result));
      all.addEventListener('abort', () => reject(failureOf(all)));
    });
  } finally {
    db.close();
  }
}

/** What is kept of a voice. Those with another `id` are of an older version. */
export class VoiceStore {
  constructor(private readonly id: string) {}

  /** The names of the parts that have already arrived. */
  async parts(): Promise<Set<string>> {
    const keys = (await transaction('readonly', (table) => table.getAllKeys())) ?? [];
    const own = `${this.id}/`;
    return new Set(
      (keys as string[]).filter((key) => key.startsWith(own)).map((key) => key.slice(own.length)),
    );
  }

  async read(part: string): Promise<Uint8Array> {
    const data = await transaction<ArrayBuffer | undefined>('readonly', (table) =>
      table.get(`${this.id}/${part}`),
    );
    if (!data) throw new Error(`${part} is not here`);
    return new Uint8Array(data);
  }

  async write(part: string, data: ArrayBuffer): Promise<void> {
    await transaction('readwrite', (table) => void table.put(data, `${this.id}/${part}`));
  }

  async removeOthers(): Promise<void> {
    await transaction('readwrite', (table) => {
      // Between the slash and the character after it there are all the names of this one.
      table.delete(IDBKeyRange.upperBound(`${this.id}/`, true));
      table.delete(IDBKeyRange.lowerBound(`${this.id}0`));
      return undefined;
    });
  }

  async starts(): Promise<number> {
    return (await transaction<number | undefined>('readonly', (table) => table.get(STARTS))) ?? 0;
  }

  async setStarts(starts: number): Promise<void> {
    await transaction('readwrite', (table) => void table.put(starts, STARTS));
  }

  async clear(): Promise<void> {
    await transaction('readwrite', (table) => void table.clear());
  }
}
