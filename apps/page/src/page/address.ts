/**
 * The page has an address on claude.ai, which the app never sees: here inside it has its own, as if the
 * page were a site. Of the outer one only a name comes in, the one after `#`.
 */

/** The names that open the page on a conversation by voice, as in `claude.ai/artifact/…#parla`. */
const TALK = new Set(['#parla', '#talk']);
/** Where one talks with JARVIS, in the app. */
const VOICE = '/voice';

const PLACE = 'jarvis-place';
/** Who comes back within this goes on from where they were. */
const PLACE_MS = 10 * 60_000;

const here = () => window.location.pathname + window.location.search;

/** The address of the app where the person was before claude.ai opened the page again. */
function lastPlace(): string {
  try {
    const { path, at } = JSON.parse(sessionStorage.getItem(PLACE) ?? '{}') as {
      path?: string;
      at?: number;
    };
    if (path && at && /^\/(?!\/)/.test(path) && Date.now() - at < PLACE_MS) return path;
  } catch {
    // Nothing is kept here: the page begins from the beginning.
  }
  return '/';
}

/** claude.ai opens the page again when it gives a permission, and when there is a new version. */
function rememberPlace(): void {
  const save = () => {
    try {
      sessionStorage.setItem(PLACE, JSON.stringify({ path: here(), at: Date.now() }));
    } catch {
      // As above.
    }
  };
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) save();
  });
}

/** Gives the app an address of its own. Returns that of the folder with the files of the page. */
export function settle(): string {
  const files = new URL('.', window.location.href).href;
  const base = document.createElement('base');
  base.href = files;
  document.head.prepend(base);
  window.history.replaceState(null, '', TALK.has(window.location.hash) ? VOICE : lastPlace());
  rememberPlace();
  return files;
}

/** An app that is not listening yet will begin from there. */
function openVoice(): void {
  if (window.location.pathname === VOICE) return;
  const nobodyAnswers = window.dispatchEvent(new Event('jarvis:talk', { cancelable: true }));
  if (nobodyAnswers) window.history.replaceState(null, '', VOICE);
}

/**
 * claude.ai writes here the name that its own address gets while the page is open, over the address of
 * the app. The app has it back before it can look, and only what the name asks for remains.
 */
export function followNames(onTalk: () => void): void {
  const { history } = window;
  let last = { state: history.state as unknown, path: here() };
  const remember = () => {
    if (!window.location.hash) last = { state: history.state as unknown, path: here() };
  };
  for (const name of ['pushState', 'replaceState'] as const) {
    const native = history[name].bind(history);
    history[name] = (...change) => {
      native(...change);
      remember();
    };
  }
  // Before the app has its own listeners.
  window.addEventListener('popstate', (event) => {
    const { hash } = window.location;
    if (!hash) return remember();
    event.stopImmediatePropagation();
    history.replaceState(last.state, '', last.path);
    if (!TALK.has(hash)) return;
    openVoice();
    onTalk();
  });
}
