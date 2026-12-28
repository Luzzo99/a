/**
 * Two windows cannot share the database: the last one opened has it. The one that had it is asked to save
 * and give way; if it does not answer, as when an iPhone has put its tab to sleep, the turn is taken from it.
 */

const NAME = 'jarvis-window';
/** The first versions of this page keep this one for themselves, and do not give way. */
const OF_THE_FIRST = 'jarvis';

type Message = 'asks' | 'gives way';
const ASK_EVERY_MS = 500;
/** A window that is awake answers much earlier. */
const ANSWER_MS = 800;
/** Enough to save. */
const SAVE_MS = 2_500;
/** After this time without going on, the person is told why. */
const SILENCE_MS = 2_000;

const seen = () =>
  new Promise<void>((resolve) => {
    if (!document.hidden) return resolve();
    const look = () => {
      if (document.hidden) return;
      document.removeEventListener('visibilitychange', look);
      resolve();
    };
    document.addEventListener('visibilitychange', look);
  });

export class Turn {
  /** Resolves when another window wants the turn, or has taken it. */
  lost: Promise<void> = new Promise(() => {});
  private tellLost: () => void = () => {};
  /** What gives the turn back, while this window has it. */
  private leave: (() => void) | undefined;
  /** What to do when the window that has the turn is about to leave it. */
  private onAnswer: () => void = () => {};
  private readonly others = new BroadcastChannel(NAME);
  private besideTheFirst: Promise<void> | undefined;

  constructor() {
    this.others.addEventListener('message', ({ data }: MessageEvent<Message>) => {
      if (data === 'gives way') return this.onAnswer();
      if (!this.leave) return;
      this.say('gives way');
      this.lose();
    });
  }

  /** Resolves when this window can use the database. `onWait` is for who has to close another one. */
  async take(onWait: () => void): Promise<void> {
    const told = setTimeout(onWait, SILENCE_MS);
    this.besideTheFirst ??= new Promise((resolve) => {
      const keep = () => {
        resolve();
        return new Promise<never>(() => {});
      };
      navigator.locks.request(OF_THE_FIRST, { mode: 'shared' }, keep).catch(() => resolve());
    });
    await this.besideTheFirst;
    clearTimeout(told);
    if (await this.request({ ifAvailable: true })) return;
    // Pages open in the background, as when claude.ai has a new version, leave it to the one in use.
    await seen();
    if (!(await this.askForIt())) await this.request({ steal: true });
  }

  /** For who finds out in another way that the turn belongs to somebody else. */
  lose(): void {
    this.tellLost();
  }

  /** Leaves it to the next one. */
  release(): void {
    this.leave?.();
    this.leave = undefined;
  }

  private say(message: Message): void {
    this.others.postMessage(message);
  }

  /** Waits for the window that has the turn, but only if it is awake. */
  private async askForIt(): Promise<boolean> {
    const patience = new AbortController();
    const giveUp = () => patience.abort();
    let end = setTimeout(giveUp, ANSWER_MS);
    this.onAnswer = () => {
      this.onAnswer = () => {};
      clearTimeout(end);
      end = setTimeout(giveUp, SAVE_MS);
    };
    this.say('asks');
    const asking = setInterval(() => this.say('asks'), ASK_EVERY_MS);
    const given = await this.request({ signal: patience.signal });
    clearTimeout(end);
    clearInterval(asking);
    return given;
  }

  /** Whether the turn is now of this window, which keeps it until it is left or taken away. */
  private request(options: LockOptions): Promise<boolean> {
    return new Promise((resolve) => {
      navigator.locks
        .request(NAME, options, (lock) => {
          resolve(lock !== null);
          if (!lock) return undefined;
          this.lost = new Promise((resolve) => (this.tellLost = resolve));
          return new Promise<void>((leave) => (this.leave = leave));
        })
        // It has not come in time or, later, another window has taken it.
        .catch(() => {
          resolve(false);
          this.leave = undefined;
          this.lose();
        });
    });
  }
}
