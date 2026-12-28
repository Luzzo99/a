import type { PageCall, ToServer } from '../messages';

/** What a page of claude.ai offers to ask Claude, with the plan of whoever is looking. */
interface Sample {
  (
    turns: PageCall['turns'],
    options: {
      onText: (progress: { text: string }) => void;
      signal: AbortSignal;
      cache: false;
      modelTier?: 'inherit' | 'default' | 'quick';
      webSearch: boolean;
      images?: Blob[];
    },
  ): Promise<{ text: string; truncated: boolean; sources?: { url: string; title: string }[] }>;
  limits(): Promise<Limits>;
}
interface Limits {
  webSearch?: object;
  images?: { maxCount: number };
  /** The values of `modelTier` that this version of Claude accepts. */
  modelTiers?: string[];
}
export interface Downloads {
  save(file: { filename: string; data: Blob }): Promise<unknown>;
}

declare global {
  interface Window {
    claude?: { use(name: string): Promise<unknown> };
  }
}

/** Null where the page is opened outside claude.ai. */
export const capability = async <T>(name: string): Promise<T | null> => {
  try {
    return ((await window.claude?.use(name)) ?? null) as T | null;
  } catch {
    return null;
  }
};

/**
 * The first touch in this window. Something may have been left halfway the last time: who has only
 * opened the page must not be asked for a permission, nor spend anything.
 */
const touched = new Promise<void>((resolve) => {
  for (const type of ['pointerdown', 'keydown']) {
    window.addEventListener(type, () => resolve(), { capture: true, once: true });
  }
});

/** The app opens after this, and so does every answer: when it does not come, they go on without it. */
const LIMITS_MS = 15_000;

/** Makes the calls that the server asks for, and gives it the answers. */
export class ClaudeLink {
  private readonly sample = capability<Sample>('sample');
  private readonly limits = Promise.race([
    this.sample.then((sample) => sample?.limits() ?? null).catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), LIMITS_MS)),
  ]);
  private readonly calls = new Map<number, AbortController>();

  constructor(private readonly post: (message: ToServer) => void) {}

  /** Tells the server what Claude can do from here. */
  async introduce(): Promise<void> {
    const known = await this.limits;
    this.post({
      type: 'claude',
      webSearch: Boolean(known?.webSearch),
      photos: known?.images?.maxCount ?? 0,
    });
  }

  async call(id: number, { turns, photos, tier, webSearch }: PageCall): Promise<void> {
    const controller = new AbortController();
    this.calls.set(id, controller);
    try {
      const sample = await this.sample;
      if (!sample) return this.post({ type: 'claude.error', id, code: 'missing' });
      await touched;
      controller.signal.throwIfAborted();
      const { text, truncated, sources } = await sample(turns, {
        onText: ({ text }) => this.post({ type: 'claude.text', id, text }),
        signal: controller.signal,
        // The same question asked again wants a new answer.
        cache: false,
        ...(await this.tierFor(tier)),
        webSearch,
        // A page that cannot send any must not even name them.
        ...(photos.length > 0
          ? { images: photos.map(({ type, data }) => new Blob([data], { type })) }
          : {}),
      });
      this.post({
        type: 'claude.answer',
        id,
        answer: {
          text,
          truncated,
          sources: (sources ?? []).map(({ url, title }) => ({ url, title })),
        },
      });
    } catch (error) {
      const { code, reason } = (error ?? {}) as { code?: unknown; reason?: unknown };
      // Asking too often and having used up one's plan come with the same code.
      const known = reason === 'usage_limit' ? reason : code;
      this.post({ type: 'claude.error', id, code: typeof known === 'string' ? known : 'unknown' });
    } finally {
      this.calls.delete(id);
    }
  }

  private async tierFor(tier: PageCall['tier']) {
    if (tier !== 'chosen') return { modelTier: tier };
    // An older Claude refuses the word, and without any it may do the same by itself.
    const inherits = (await this.limits)?.modelTiers?.includes('inherit');
    return inherits ? { modelTier: 'inherit' as const } : {};
  }

  abort(id: number): void {
    this.calls.get(id)?.abort();
  }

  /** Who was asking is no longer there: the answers would be paid for nothing. */
  abortAll(): void {
    for (const call of this.calls.values()) call.abort();
  }
}
