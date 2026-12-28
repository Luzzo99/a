import { capability, type Downloads } from './claude';

/**
 * The page lives inside another one, which forbids part of what the app asks of a browser. Here those
 * requests go the way that is allowed.
 */

/** Text kept only while the page is open, where the browser keeps nothing. */
class MemoryStorage implements Storage {
  [name: string]: unknown;
  private readonly values = new Map<string, string>();

  get length(): number {
    return this.values.size;
  }
  key = (index: number) => [...this.values.keys()][index] ?? null;
  getItem = (key: string) => this.values.get(key) ?? null;
  setItem = (key: string, value: string) => void this.values.set(key, value);
  removeItem = (key: string) => void this.values.delete(key);
  clear = () => this.values.clear();
}

export function ensureLocalStorage(): void {
  try {
    window.localStorage.setItem('jarvis-check', '1');
    window.localStorage.removeItem('jarvis-check');
  } catch {
    Object.defineProperty(window, 'localStorage', { value: new MemoryStorage() });
  }
}

/** Whether the browser keeps a database for this page. */
export function canKeepData(): Promise<boolean> {
  const name = 'jarvis-check';
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(name);
      request.addEventListener('error', () => resolve(false));
      request.addEventListener('success', () => {
        request.result.close();
        indexedDB.deleteDatabase(name);
        resolve(true);
      });
    } catch {
      resolve(false);
    }
  });
}

const PLACE = 'jarvis-place';
/** Who comes back within this goes on from where they were. */
const PLACE_MS = 10 * 60_000;

/** The address of the app where the person was before claude.ai opened the page again. */
export function lastPlace(): string {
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
export function rememberPlace(): void {
  const save = () => {
    try {
      const { pathname, search } = window.location;
      sessionStorage.setItem(PLACE, JSON.stringify({ path: pathname + search, at: Date.now() }));
    } catch {
      // As above.
    }
  };
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) save();
  });
}

/** Saved through claude.ai, which asks the person: a page cannot start a download by itself. */
async function save(link: HTMLAnchorElement, data: Blob): Promise<void> {
  const downloads = await capability<Downloads>('downloads');
  if (!downloads) return HTMLElement.prototype.click.call(link);
  // Whoever says no has decided: there is nothing to tell them.
  await downloads.save({ filename: link.download, data }).catch(() => undefined);
}

/** The app saves a file by clicking a link that it never shows. */
export function redirectDownloads(): void {
  const blobs = new Map<string, Blob>();
  const createObjectURL = URL.createObjectURL.bind(URL);
  const revokeObjectURL = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = (object) => {
    const url = createObjectURL(object);
    if (object instanceof Blob) blobs.set(url, object);
    return url;
  };
  URL.revokeObjectURL = (url) => {
    blobs.delete(url);
    revokeObjectURL(url);
  };
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    const data = this.download ? blobs.get(this.href) : undefined;
    if (data) void save(this, data);
    else HTMLElement.prototype.click.call(this);
  };
}

/** Only a link can open another site from here. */
export function redirectWindows(): void {
  window.open = (url) => {
    const link = document.createElement('a');
    link.href = String(url ?? '');
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.append(link);
    link.click();
    link.remove();
    return null;
  };
}
