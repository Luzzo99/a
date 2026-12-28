import { followNames, settle } from './address';
import { canKeepData, ensureLocalStorage, redirectDownloads, redirectWindows } from './browser';
import { ask, leave, wait } from './cover';
import { LocalServer } from './local-server';
import { texts } from './texts';
import { Turn } from './turn';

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
  wait(texts.preparing, 0);
  const files = settle();
  let wantedHere = () => {};
  followNames(() => wantedHere());
  ensureLocalStorage();
  redirectDownloads();
  redirectWindows();
  const keep = await canKeepData();
  if (!keep) await ask(texts.forgetful, { goOn: texts.goOn });
  // Where nothing is kept every window has its own database, and there is nothing to share.
  const turn = keep ? new Turn() : null;
  const server = new LocalServer(files, keep, () => turn?.lose());
  server.redirectRequests((path) => {
    if (path !== FIRST) setTimeout(leave, 100);
  });
  const start = async () => {
    await server.start();
    setTimeout(leave, LATEST_MS);
  };
  const takeTurn = () => turn?.take(() => wait(texts.closeOther, null));
  await takeTurn();
  startApp();
  if (!turn) return start();
  for (;;) {
    void start();
    await turn.lost;
    // The app speaks and listens by itself, and nobody is looking at it any more.
    window.dispatchEvent(new Event('jarvis:quiet'));
    await server.stop();
    turn.release();
    await new Promise<void>((resolve) => {
      wantedHere = resolve;
      void ask(texts.elsewhere, { here: texts.here }).then(() => resolve());
    });
    await takeTurn();
  }
}

void main();
