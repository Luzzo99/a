import { retry } from '@jarvis/shared';
import type { Say } from '@jarvis/voice-engine/engine';
import { Remote, type Reply } from '@jarvis/voice-engine/remote';
import { ModelProblem, type VoiceHome } from '../../../backend/src/voice/own-model';
import type { VoiceFiles } from './voice-list';
import { VoiceStore } from './voice-store';

const ATTEMPTS = 5;
/** After so many starts that did not get to the end, it is better to do without. */
const MOST_STARTS = 2;

type Store = Pick<
  VoiceStore,
  'parts' | 'write' | 'removeOthers' | 'starts' | 'setStarts' | 'clear'
>;
interface PageVoiceOptions {
  store: Store;
  retryBaseMs: number;
}

/** The natural voice in a page: its files come from the same place, and the browser keeps them. */
export class PageVoice implements VoiceHome {
  readonly size: number;
  private readonly store: Store;
  private readonly retryBaseMs: number;

  constructor(
    private readonly list: VoiceFiles,
    /** The address of the folder of its files. */
    private readonly folder: URL,
    { store = new VoiceStore(list.id), retryBaseMs = 1_000 }: Partial<PageVoiceOptions> = {},
  ) {
    this.store = store;
    this.retryBaseMs = retryBaseMs;
    this.size = this.parts.reduce((sum, { size }) => sum + size, 0);
  }

  private get parts() {
    return this.list.files.flatMap(({ parts }) => parts);
  }

  async isReady(): Promise<boolean> {
    const here = await this.store.parts();
    if (!this.parts.every(({ name }) => here.has(name))) return false;
    if ((await this.store.starts()) < MOST_STARTS) return true;
    throw new ModelProblem({
      it: 'Le ultime volte la voce naturale non è riuscita a partire: forse questo dispositivo non ha abbastanza memoria libera. Per ora uso la sua voce.',
      en: 'The last times the natural voice could not start: this device may not have enough free memory. For now I use its own voice.',
    });
  }

  async fetch(onReceived: (bytes: number) => void, signal: AbortSignal): Promise<void> {
    const { store } = this;
    await store.setStarts(0);
    await store.removeOthers();
    const here = await store.parts();
    const missing = this.parts.filter(({ name }) => !here.has(name));
    let received = this.size - missing.reduce((sum, { size }) => sum + size, 0);
    onReceived(received);
    for (const { name, size } of missing) {
      const data = await retry(
        () => this.download(name, size, (bytes) => onReceived(received + bytes), signal),
        { attempts: ATTEMPTS, baseDelayMs: this.retryBaseMs, signal, shouldRetry: () => true },
      ).catch((error: unknown) => {
        throw new ModelProblem(
          {
            it: 'La voce naturale non arriva: controlla la connessione e riprova. Ciò che è già arrivato resta qui.',
            en: 'The natural voice does not arrive: check the connection and try again. What has already arrived stays here.',
          },
          { cause: error },
        );
      });
      await store.write(name, data).catch((error: unknown) => {
        if ((error as Error).name !== 'QuotaExceededError') throw error;
        throw new ModelProblem(
          {
            it: 'Il browser non ha spazio per la voce naturale: libera un po’ di memoria sul dispositivo e riprova.',
            en: 'The browser has no room for the natural voice: free some space on the device and try again.',
          },
          { cause: error },
        );
      });
      received += size;
    }
    signal.throwIfAborted();
  }

  private async download(
    name: string,
    size: number,
    onReceived: (bytes: number) => void,
    signal: AbortSignal,
  ): Promise<ArrayBuffer> {
    // The browser would keep a second copy of it.
    const response = await fetch(new URL(name, this.folder), { signal, cache: 'no-store' });
    if (!response.ok || !response.body) throw new Error(`${name}: ${response.status}`);
    const data = new Uint8Array(size);
    let received = 0;
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        // More than there should be does not fit: it is not the right file.
        data.set(value, received);
        received += value.length;
        onReceived(received);
      }
    } finally {
      void reader.cancel().catch(() => undefined);
    }
    if (received !== size) throw new Error(`${name} is not whole`);
    return data.buffer;
  }

  remove(): Promise<void> {
    return this.store.clear();
  }

  open(): Remote<Say, Uint8Array> {
    const worker = new Worker(new URL('voice.js', import.meta.url), { type: 'module' });
    worker.postMessage(this.list);
    const voice = new Remote<Say, Uint8Array>(
      {
        send: (message) => worker.postMessage(message),
        listen: (listener) =>
          worker.addEventListener('message', ({ data }: MessageEvent<Reply<Uint8Array>>) =>
            listener(data),
          ),
      },
      () => worker.terminate(),
    );
    worker.addEventListener('error', ({ message }) => voice.fail(new Error(message)));
    return voice;
  }
}
