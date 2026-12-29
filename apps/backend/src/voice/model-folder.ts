import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readFile, stat, statfs } from 'node:fs/promises';
import { availableParallelism, totalmem } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { backoffDelay, sleep } from '@jarvis/shared';
import type { OwnModelName } from '@jarvis/types';
import {
  EAR_MODEL_FILES,
  EAR_MODEL_ID,
  EAR_SOURCE,
  MODEL_FILES,
  MODEL_ID,
  SOURCE,
  type ModelList,
} from '@jarvis/voice-engine';
import type { Say } from '@jarvis/voice-engine/engine';
import { Remote } from '@jarvis/voice-engine/remote';
import type { Recording } from '@jarvis/voice-engine/wav';
import type { Config } from '../core/config';
import { FOR_BIG_FILES, move, remove } from '../core/files';
import type { ModelTask } from './model-worker';
import { ModelProblem, type EarsHome, type ModelHome, type VoiceHome } from './own-model';

const WORKER_URL = new URL(
  import.meta.url.endsWith('.ts') ? './model-worker.ts' : './model-worker.js',
  import.meta.url,
);
/** More threads than these are not worth what they take from everything else. */
const MOST_THREADS = 4;
/** How many times in a row the connection may give nothing at all. */
const ATTEMPTS = 6;
/** A download that says nothing for this long is not going to go on. */
const SILENCE_MS = 45_000;
const MEGABYTE = 1e6;

const MODELS = {
  voice: {
    id: MODEL_ID,
    files: MODEL_FILES,
    source: SOURCE,
    /** What it takes on the disk while it gets ready: the archive, and what is in it. */
    room: 300 * MEGABYTE,
    unreachable: {
      it: 'Non riesco a scaricare la voce naturale: controlla che il computer sia collegato a Internet.',
      en: 'The natural voice cannot be downloaded: check that the computer is connected to the Internet.',
    },
    noRoom: {
      it: 'Sul disco non c’è abbastanza spazio per la voce naturale: ne servono circa 300 MB.',
      en: 'There is not enough room on the disk for the natural voice: it takes about 300 MB.',
    },
    gone: {
      it: 'La voce naturale non è più dov’era pubblicata: serve una versione più recente di JARVIS.',
      en: 'The natural voice is not where it was published any more: a newer version of JARVIS is needed.',
    },
    wrong: {
      it: 'Il file della voce naturale non è quello giusto: l’ho buttato via senza aprirlo.',
      en: 'The file of the natural voice is not the right one: it was thrown away without opening it.',
    },
  },
  ears: {
    id: EAR_MODEL_ID,
    files: EAR_MODEL_FILES,
    source: EAR_SOURCE,
    room: 1_200 * MEGABYTE,
    unreachable: {
      it: 'Non riesco a scaricare l’ascolto privato: controlla che il computer sia collegato a Internet.',
      en: 'Private listening cannot be downloaded: check that the computer is connected to the Internet.',
    },
    noRoom: {
      it: 'Sul disco non c’è abbastanza spazio per l’ascolto privato: per prepararlo servono circa 1,2 GB, poi ne occupa 0,7.',
      en: 'There is not enough room on the disk for private listening: getting it ready takes about 1.2 GB, then it needs 0.7.',
    },
    gone: {
      it: 'L’ascolto privato non è più dov’era pubblicato: serve una versione più recente di JARVIS.',
      en: 'Private listening is not where it was published any more: a newer version of JARVIS is needed.',
    },
    wrong: {
      it: 'Il file dell’ascolto privato non è quello giusto: l’ho buttato via senza aprirlo.',
      en: 'The file of private listening is not the right one: it was thrown away without opening it.',
    },
  },
} as const;

/** The connection has failed: it may work again. */
class NoConnection extends Error {}

const startWorker = (task: ModelTask) =>
  new Worker(WORKER_URL, {
    workerData: task,
    env: {},
    execArgv: [],
    stdout: true,
    stderr: true,
  });

const sizeOf = async (file: string) => (await stat(file).catch(() => null))?.size ?? 0;

export interface ModelFolderOptions {
  source?: { url: string; size: number; sha256: string };
  room?: number;
  retryBaseMs?: number;
}

/** A model on a computer: fetched from who publishes it, and kept in a folder. */
class ModelFolder<Asked, Answer> implements ModelHome<Asked, Answer> {
  readonly size: number;
  private readonly source: Required<ModelFolderOptions>['source'];
  private readonly room: number;
  private readonly retryBaseMs: number;
  private readonly list: string;
  private readonly archive: string;
  private readonly files: string;
  private readonly unfinished: string;

  constructor(
    private readonly name: OwnModelName,
    private readonly folder: string,
    { source, room, retryBaseMs = 1_000 }: ModelFolderOptions = {},
  ) {
    this.source = source ?? MODELS[name].source;
    this.room = room ?? MODELS[name].room;
    this.size = this.source.size;
    this.retryBaseMs = retryBaseMs;
    this.list = `${name}.json`;
    this.archive = join(folder, 'archive');
    this.files = join(folder, 'files');
    this.unfinished = join(folder, 'new');
  }

  async isReady(): Promise<boolean> {
    const text = await readFile(join(this.files, this.list), 'utf8').catch(() => null);
    if (!text) return false;
    const list = JSON.parse(text) as ModelList;
    const { id, files } = MODELS[this.name];
    if (list.id !== id) return false;
    const sizes = new Map(list.files.map(({ name, size }) => [name, size]));
    const found = await Promise.all(
      files.map(async (name) => (await sizeOf(join(this.files, name))) === sizes.get(name)),
    );
    return found.every(Boolean);
  }

  async fetch(onReceived: (bytes: number) => void, signal: AbortSignal): Promise<void> {
    const { unreachable, noRoom } = MODELS[this.name];
    try {
      await mkdir(this.folder, { recursive: true, mode: 0o700 });
      // Somebody may have switched off the computer half way.
      await remove(this.unfinished, FOR_BIG_FILES);
      await this.checkRoom();
      await this.download(onReceived, signal);
      await this.check(signal);
      await this.unpack(signal);
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof NoConnection) throw new ModelProblem(unreachable, { cause: error });
      if ((error as NodeJS.ErrnoException).code === 'ENOSPC') {
        throw new ModelProblem(noRoom, { cause: error });
      }
      throw error;
    }
  }

  /** Better to say it now than to fill the disk of who has other things to do with it. */
  private async checkRoom(): Promise<void> {
    const { bavail, bsize } = await statfs(this.folder);
    if (bavail * bsize < this.room - (await sizeOf(this.archive))) {
      throw new ModelProblem(MODELS[this.name].noRoom);
    }
  }

  /** Goes on from where it was: a connection may end before a hundred megabytes do. */
  private async download(onReceived: (bytes: number) => void, signal: AbortSignal): Promise<void> {
    let failures = 0;
    for (;;) {
      const before = await sizeOf(this.archive);
      onReceived(before);
      if (before >= this.size) return;
      try {
        await this.receive(before, onReceived, signal);
      } catch (error) {
        if (signal.aborted || !(error instanceof NoConnection)) throw error;
        // As long as something arrives it is worth going on.
        failures = (await sizeOf(this.archive)) > before ? 1 : failures + 1;
        if (failures >= ATTEMPTS) throw error;
        await sleep(backoffDelay(failures, this.retryBaseMs, 30_000), signal);
      }
    }
  }

  private async receive(
    before: number,
    onReceived: (bytes: number) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const silence = new AbortController();
    const listen = () => setTimeout(() => silence.abort(), SILENCE_MS);
    let timer = listen();
    const connected = async <T>(step: Promise<T>): Promise<T> => {
      try {
        return await step;
      } catch (error) {
        throw new NoConnection('The archive does not arrive', { cause: error });
      }
    };
    try {
      const response = await connected(
        fetch(this.source.url, {
          headers: before > 0 ? { range: `bytes=${before}-` } : {},
          signal: AbortSignal.any([signal, silence.signal]),
        }),
      );
      const { status, body } = response;
      if (!response.ok || !body) {
        await body?.cancel();
        // Who has nothing after this point has another file.
        if (status === 416) await this.throwAway();
        if (status === 404 || status === 410) throw new ModelProblem(MODELS[this.name].gone);
        throw new NoConnection(`The archive: ${status}`);
      }
      let received = status === 206 ? before : 0;
      const file = await open(this.archive, received > 0 ? 'a' : 'w', 0o600);
      try {
        const chunks = (body as unknown as AsyncIterable<Uint8Array, void>)[Symbol.asyncIterator]();
        for (;;) {
          const { done, value } = await connected(chunks.next());
          if (done) break;
          received += value.length;
          if (received > this.size) await this.throwAway();
          await file.write(value);
          onReceived(received);
          clearTimeout(timer);
          timer = listen();
        }
      } finally {
        await file.close();
      }
      if (received < this.size) throw new NoConnection('The archive is not whole');
    } finally {
      clearTimeout(timer);
      silence.abort();
    }
  }

  /** What is not the file we know is not kept: nothing of it is ever read. */
  private async throwAway(): Promise<never> {
    await remove(this.archive, FOR_BIG_FILES);
    throw new ModelProblem(MODELS[this.name].wrong);
  }

  private async check(signal: AbortSignal): Promise<void> {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(this.archive, { signal })) {
      hash.update(chunk as Buffer);
    }
    if (hash.digest('hex') !== this.source.sha256) await this.throwAway();
  }

  private async unpack(signal: AbortSignal): Promise<void> {
    const { name: model, archive, unfinished, files, list } = this;
    await mkdir(unfinished, { mode: 0o700 });
    const worker = startWorker({ type: 'prepare', model, archive, folder: unfinished, list });
    const stop = () => void worker.terminate();
    signal.addEventListener('abort', stop);
    try {
      await new Promise<void>((resolve, reject) => {
        worker.once('error', reject);
        worker.once('exit', (code) => {
          if (code === 0) resolve();
          else reject(new Error('The model was not prepared'));
        });
      });
      await remove(files, FOR_BIG_FILES);
      await move(unfinished, files, FOR_BIG_FILES);
    } catch (error) {
      // The disk may be full because of it, and there are other things on it.
      await remove(unfinished, FOR_BIG_FILES);
      throw error;
    } finally {
      signal.removeEventListener('abort', stop);
    }
    await remove(archive, FOR_BIG_FILES);
  }

  remove(): Promise<void> {
    return remove(this.folder, FOR_BIG_FILES);
  }

  open(): Remote<Asked, Answer> {
    const threads = Math.max(1, Math.min(MOST_THREADS, availableParallelism() - 1));
    const worker = startWorker({ type: 'work', model: this.name, folder: this.files, threads });
    const model = new Remote<Asked, Answer>(
      {
        send: (message) => worker.postMessage(message),
        listen: (listener) => worker.on('message', listener),
      },
      () => void worker.terminate(),
    );
    worker.once('error', (error) => model.fail(error));
    worker.once('exit', () => model.fail(new Error('The thread of the model has ended')));
    return model;
  }
}

/** While they listen the ears take more than a gigabyte: with less than this nothing else would work. */
const EARS_MEMORY = 4.5e9;

/** A container is often given less than what its computer has: whoever takes more is ended. */
const memoryHere = () => Math.min(totalmem(), process.constrainedMemory() || Infinity);

/** The models that a server can have: none when it is for many people, who would wait for each other. */
export function modelsFor(
  { maxAccounts, role, dataDir }: Pick<Config, 'maxAccounts' | 'role' | 'dataDir'>,
  memory = memoryHere(),
): { voiceHome?: VoiceHome; earsHome?: EarsHome } {
  if (maxAccounts !== 1 || role !== 'all') return {};
  return {
    voiceHome: voiceIn(join(dataDir, 'voice')),
    ...(memory > EARS_MEMORY && { earsHome: earsIn(join(dataDir, 'ears')) }),
  };
}

export const voiceIn = (folder: string, options?: ModelFolderOptions): VoiceHome =>
  new ModelFolder<Say, Uint8Array>('voice', folder, options);
export const earsIn = (folder: string, options?: ModelFolderOptions): EarsHome =>
  new ModelFolder<Recording, string>('ears', folder, options);
