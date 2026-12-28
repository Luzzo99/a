/** Nothing is around the app of a phone. */
export const followHost = (): (() => void) => () => undefined;

/** What the shortcuts of an iPhone open to talk with JARVIS. The app has its own addresses (`app.config.ts`). */
export const talkAddress = (): string | null => 'jarvis://voice';
