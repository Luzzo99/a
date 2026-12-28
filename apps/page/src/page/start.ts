import type { FromServer, ToServer } from '../messages';
import {
  canKeepData,
  ensureLocalStorage,
  lastPlace,
  redirectDownloads,
  redirectWindows,
  rememberPlace,
} from './browser';
import { ClaudeLink } from './claude';
import { ServerLink } from './server-link';
import { texts } from './texts';

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const opening = element('opening');
const text = element('opening-text');
const progress = element<HTMLProgressElement>('opening-progress');
const actions = element('opening-actions');

/** Shows a text and, when there is something to decide, waits for the answer. */
function ask<T extends string>(message: string, choices: Record<T, string>): Promise<T> {
  text.textContent = message;
  progress.hidden = true;
  return new Promise((resolve) => {
    actions.replaceChildren(
      ...Object.entries<string>(choices).map(([choice, label]) => {
        const button = document.createElement('button');
        button.textContent = label;
        button.addEventListener('click', () => {
          actions.replaceChildren();
          resolve(choice as T);
        });
        return button;
      }),
    );
  });
}

function wait(message: string, done: number | null): void {
  text.textContent = message;
  progress.hidden = done === null;
  progress.value = done ?? 0;
}

/** After this time without the other window giving way, the person is told. */
const LOCK_MS = 2_000;

/** Two windows cannot share the database: the second one waits for its turn. */
async function takeTurn(): Promise<void> {
  const told = setTimeout(() => wait(texts.elsewhere, null), LOCK_MS);
  await new Promise<void>((resolve) => {
    const held = () => {
      resolve();
      // Kept until the page is closed.
      return new Promise<never>(() => {});
    };
    if (navigator.locks) navigator.locks.request('jarvis', held).catch(() => resolve());
    else resolve();
  });
  clearTimeout(told);
}

/** The addresses of the app are here, as if the page were a site of its own. */
function settle(): string {
  const files = new URL('.', window.location.href).href;
  const base = document.createElement('base');
  base.href = files;
  document.head.prepend(base);
  window.history.replaceState(null, '', lastPlace());
  rememberPlace();
  return files;
}

function leave(): void {
  // Something waits for an answer.
  if (actions.hasChildNodes() || !opening.isConnected) return;
  opening.classList.add('leaving');
  setTimeout(() => {
    if (opening.classList.contains('leaving')) opening.remove();
  }, 400);
}

/** Comes back over the app, to say what the app cannot know. */
async function tell(message: string): Promise<void> {
  opening.classList.remove('leaving');
  document.body.append(opening);
  await ask(message, { goOn: texts.goOn });
  leave();
}

class Opening {
  private worker: Worker | undefined;
  private readonly post = (message: ToServer, transfer: Transferable[] = []) =>
    this.worker?.postMessage(message, transfer);
  private readonly server = new ServerLink(this.post);
  private readonly claude = new ClaudeLink(this.post);
  private settled: { resolve: () => void; reject: (error: Error) => void } | undefined;
  private tellReady: () => void = () => {};
  private readonly ready = new Promise<void>((resolve) => (this.tellReady = resolve));

  constructor(
    private readonly files: string,
    private readonly keep: boolean,
  ) {}

  /** Starts the server, again and again if the person wants to retry. */
  async start(): Promise<void> {
    for (;;) {
      wait(texts.preparing, 0);
      try {
        await this.open({ type: 'start', files: this.files, keep: this.keep });
        this.tellReady();
        return;
      } catch {
        await this.repair();
      }
    }
  }

  private async repair(): Promise<void> {
    const choice = await ask(texts.failed, { retry: texts.retry, restart: texts.restart });
    if (choice === 'retry') return;
    const sure = { forget: texts.restartNow, cancel: texts.cancel };
    if ((await ask(texts.restartSure, sure)) === 'forget') {
      await this.open({ type: 'forget' }).catch(() => undefined);
    }
  }

  /** Every attempt has a worker of its own: a fault may have left the last one in pieces. */
  private open(message: ToServer): Promise<void> {
    this.worker?.terminate();
    this.worker = new Worker(new URL('server/server.js', this.files), { type: 'module' });
    return new Promise<void>((resolve, reject) => {
      this.settled = { resolve, reject };
      this.worker?.addEventListener('message', ({ data }: MessageEvent<FromServer>) =>
        this.receive(data),
      );
      this.worker?.addEventListener('error', () => reject(new Error('The server stopped')));
      this.post(message);
      void this.claude.introduce();
    });
  }

  private receive(message: FromServer): void {
    switch (message.type) {
      case 'progress':
        progress.value = message.done;
        return;
      case 'ready':
      case 'forgotten':
        this.settled?.resolve();
        return;
      case 'failed':
        this.settled?.reject(new Error('The server did not start'));
        return;
      case 'unsaved':
        void this.ready.then(() => tell(texts.unsaved));
        return;
      case 'claude.call':
        void this.claude.call(message.id, message.call);
        return;
      case 'claude.abort':
        this.claude.abort(message.id);
        return;
      default:
        this.server.receive(message);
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
      await this.ready;
      const response = await this.server.fetch(url, init);
      onAnswer(url.pathname);
      return response;
    };
  }
}

/** The scripts of the app, already downloaded, in the order in which they must run. */
function startApp(): void {
  for (const { href } of document.querySelectorAll<HTMLLinkElement>('link[rel=preload]')) {
    const script = document.createElement('script');
    script.src = href;
    script.async = false;
    document.body.append(script);
  }
}

/** What it can do is asked before anything else: only the answer after that one shows a page. */
const FIRST = '/v1/capabilities';
/** The app shows its own state by then, whatever it is. */
const LATEST_MS = 6_000;

async function main(): Promise<void> {
  progress.setAttribute('aria-label', texts.progress);
  wait(texts.preparing, 0);
  const files = settle();
  ensureLocalStorage();
  redirectDownloads();
  redirectWindows();
  await takeTurn();
  const keep = await canKeepData();
  if (!keep) await ask(texts.forgetful, { goOn: texts.goOn });
  const page = new Opening(files, keep);
  page.redirectRequests((path) => {
    if (path !== FIRST) setTimeout(leave, 100);
  });
  startApp();
  await page.start();
  setTimeout(leave, LATEST_MS);
}

void main();
