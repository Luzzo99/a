import type { FromServer, ToServer } from '../messages';
import { ClaudeLink } from './claude';
import { ask, tell, wait } from './cover';
import { ServerLink } from './server-link';
import { texts } from './texts';

/** Holds back who comes before it is opened, more than once. */
class Gate {
  opened!: Promise<void>;
  open!: () => void;

  constructor() {
    this.close();
  }
  close(): void {
    this.opened = new Promise((resolve) => (this.open = resolve));
  }
}

/** To save what has been done. After this time another window may already have taken the data. */
const STOP_MS = 1_500;

/** The server of the app, which lives in a worker of this page. */
export class LocalServer {
  private worker: Worker | undefined;
  private readonly post = (message: ToServer, transfer: Transferable[] = []) =>
    this.worker?.postMessage(message, transfer);
  private readonly link = new ServerLink(this.post);
  private readonly claude = new ClaudeLink(this.post);
  private settled: { resolve: () => void; reject: (error: Error) => void } | undefined;
  private readonly ready = new Gate();

  constructor(
    private readonly files: string,
    private readonly keep: boolean,
    /** Another window has the data now: nothing done here is kept. */
    private readonly onTaken: () => void,
  ) {}

  /** Starts it, again and again if the person wants to retry. */
  async start(): Promise<void> {
    for (;;) {
      wait(texts.preparing, 0);
      try {
        await this.launch({ type: 'start', files: this.files, keep: this.keep });
        this.ready.open();
        return;
      } catch {
        this.end();
        await this.repair();
      }
    }
  }

  private async repair(): Promise<void> {
    const choice = await ask(texts.failed, { retry: texts.retry, restart: texts.restart });
    if (choice === 'retry') return;
    const sure = { forget: texts.restartNow, cancel: texts.cancel };
    if ((await ask(texts.restartSure, sure)) === 'forget') {
      await this.launch({ type: 'forget' }).catch(() => undefined);
    }
  }

  /** Every attempt has a worker of its own: a fault may have left the last one in pieces. */
  private launch(message: ToServer): Promise<void> {
    this.end();
    const worker = new Worker(new URL('server/server.js', this.files), { type: 'module' });
    this.worker = worker;
    return new Promise<void>((resolve, reject) => {
      this.settled = { resolve, reject };
      worker.addEventListener('message', ({ data }: MessageEvent<FromServer>) => {
        // One that has failed may still be telling how far it had come.
        if (worker === this.worker) this.receive(data);
      });
      worker.addEventListener('error', () => reject(new Error('The server stopped')));
      this.post(message);
      void this.claude.introduce();
    });
  }

  private end(): void {
    this.worker?.terminate();
    this.worker = undefined;
  }

  /** Saves what has been done and stops. What the app asks from now on waits for the next start. */
  async stop(): Promise<void> {
    this.ready.close();
    await new Promise<void>((resolve) => {
      if (!this.worker) return resolve();
      this.settled = { resolve, reject: () => resolve() };
      this.post({ type: 'stop' });
      setTimeout(resolve, STOP_MS);
    });
    this.end();
    this.claude.abortAll();
    this.link.interrupt();
  }

  private receive(message: FromServer): void {
    switch (message.type) {
      case 'progress':
        wait(texts.preparing, message.done);
        return;
      case 'waiting':
        wait(texts.closeOther, null);
        return;
      case 'ready':
      case 'forgotten':
      case 'stopped':
        this.settled?.resolve();
        return;
      case 'failed':
        this.settled?.reject(new Error('The server did not start'));
        return;
      case 'unsaved':
        void this.ready.opened.then(() => tell(texts.unsaved));
        return;
      case 'taken':
        this.onTaken();
        return;
      case 'claude.call':
        void this.claude.call(message.id, message.call);
        return;
      case 'claude.abort':
        this.claude.abort(message.id);
        return;
      default:
        this.link.receive(message);
    }
  }

  /**
   * The app believes that it is talking with a server at the address of the page. What it asks before
   * that server is ready waits.
   */
  redirectRequests(onAnswer: (path: string) => void): void {
    const native = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input, document.baseURI);
      if (url.origin !== window.location.origin || !url.pathname.startsWith('/v1/')) {
        return native(input, init);
      }
      await this.ready.opened;
      const response = await this.link.fetch(url, init);
      onAnswer(url.pathname);
      return response;
    };
  }
}
