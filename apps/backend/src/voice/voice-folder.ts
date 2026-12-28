import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { backoffDelay, sleep } from '@jarvis/shared';
import { MODEL_FILES, MODEL_ID, SOURCE, type VoiceList } from '@jarvis/voice-engine';
import { RemoteVoice } from '@jarvis/voice-engine/remote';
import { VoiceProblem, type VoiceHome } from './natural-voice';
import type { VoiceTask } from './voice-worker';

const WORKER_URL = new URL(
  import.meta.url.endsWith('.ts') ? './voice-worker.ts' : './voice-worker.js',
  import.meta.url,
);
const LIST = 'voice.json';
/** More threads than these are not worth what they take from everything else. */
const MOST_THREADS = 4;
/** How many times in a row the connection may give nothing at all. */
const ATTEMPTS = 6;
/** A download that says nothing for this long is not going to go on. */
const SILENCE_MS = 45_000;

/** The connection has failed: it may work again. */
class NoConnection extends Error {}

const startWorker = (task: VoiceTask) =>
  new Worker(WORKER_URL, {
    workerData: task,
    env: {},
    execArgv: [],
    stdout: true,
    stderr: true,
  });

const sizeOf = async (file: string) => (await stat(file).catch(() => null))?.size ?? 0;

export interface VoiceFolderOptions {
  source?: { url: string; size: number; sha256: string };
  retryBaseMs?: number;
}

/** The natural voice on a computer: fetched from who publishes it, and kept in a folder. */
export class VoiceFolder implements VoiceHome {
  readonly size: number;
  private readonly source: Required<VoiceFolderOptions>['source'];
  private readonly retryBaseMs: number;
  private readonly archive: string;
  private readonly files: string;
  private readonly unfinished: string;

  constructor(
    private readonly folder: string,
    { source = SOURCE, retryBaseMs = 1_000 }: VoiceFolderOptions = {},
  ) {
    this.source = source;
    this.size = source.size;
    this.retryBaseMs = retryBaseMs;
    this.archive = join(folder, 'archive');
    this.files = join(folder, 'files');
    this.unfinished = join(folder, 'new');
  }

  async isReady(): Promise<boolean> {
    const text = await readFile(join(this.files, LIST), 'utf8').catch(() => null);
    if (!text) return false;
    const list = JSON.parse(text) as VoiceList;
    if (list.id !== MODEL_ID) return false;
    const sizes = new Map(list.files.map(({ name, size }) => [name, size]));
    const found = await Promise.all(
      MODEL_FILES.map(async (name) => (await sizeOf(join(this.files, name))) === sizes.get(name)),
    );
    return found.every(Boolean);
  }

  async fetch(onReceived: (bytes: number) => void, signal: AbortSignal): Promise<void> {
    try {
      await mkdir(this.folder, { recursive: true, mode: 0o700 });
      await this.download(onReceived, signal);
      await this.check(signal);
      await this.unpack(signal);
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof NoConnection) {
        throw new VoiceProblem(
          'Non riesco a scaricare la voce naturale: controlla che il computer sia collegato a Internet.',
          'The natural voice cannot be downloaded: check that the computer is connected to the Internet.',
          { cause: error },
        );
      }
      if ((error as NodeJS.ErrnoException).code === 'ENOSPC') {
        throw new VoiceProblem(
          'Sul disco non c’è abbastanza spazio per la voce naturale: ne servono circa 300 MB.',
          'There is not enough room on the disk for the natural voice: it takes about 300 MB.',
          { cause: error },
        );
      }
      throw error;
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
        throw new NoConnection('The archive of the voice does not arrive', { cause: error });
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
        if (status === 404 || status === 410) {
          throw new VoiceProblem(
            'La voce naturale non è più dov’era pubblicata: serve una versione più recente di JARVIS.',
            'The natural voice is not where it was published any more: a newer version of JARVIS is needed.',
          );
        }
        throw new NoConnection(`The archive of the voice: ${status}`);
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
      if (received < this.size) throw new NoConnection('The archive of the voice is not whole');
    } finally {
      clearTimeout(timer);
      silence.abort();
    }
  }

  /** What is not the file we know is not kept: nothing of it is ever read. */
  private async throwAway(): Promise<never> {
    await rm(this.archive, { force: true });
    throw new VoiceProblem(
      'Il file della voce naturale non è quello giusto: l’ho buttato via senza aprirlo.',
      'The file of the natural voice is not the right one: it was thrown away without opening it.',
    );
  }

  private async check(signal: AbortSignal): Promise<void> {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(this.archive, { signal })) {
      hash.update(chunk as Buffer);
    }
    if (hash.digest('hex') !== this.source.sha256) await this.throwAway();
  }

  private async unpack(signal: AbortSignal): Promise<void> {
    const { archive, unfinished, files } = this;
    await rm(unfinished, { recursive: true, force: true });
    await mkdir(unfinished, { mode: 0o700 });
    const worker = startWorker({ type: 'prepare', archive, folder: unfinished, list: LIST });
    const stop = () => void worker.terminate();
    signal.addEventListener('abort', stop);
    try {
      await new Promise<void>((resolve, reject) => {
        worker.once('error', reject);
        worker.once('exit', (code) => {
          if (code === 0) resolve();
          else reject(new Error('The voice was not prepared'));
        });
      });
    } finally {
      signal.removeEventListener('abort', stop);
    }
    await rm(files, { recursive: true, force: true });
    await rename(unfinished, files);
    await rm(archive, { force: true });
  }

  remove(): Promise<void> {
    return rm(this.folder, { recursive: true, force: true, maxRetries: 5 });
  }

  open(): RemoteVoice {
    const threads = Math.max(1, Math.min(MOST_THREADS, availableParallelism() - 1));
    const worker = startWorker({ type: 'speak', folder: this.files, threads });
    const voice = new RemoteVoice(
      {
        send: (message) => worker.postMessage(message),
        listen: (listener) => worker.on('message', listener),
      },
      () => void worker.terminate(),
    );
    worker.once('error', (error) => voice.fail(error));
    worker.once('exit', () => voice.fail(new Error('The thread of the voice has ended')));
    return voice;
  }
}
