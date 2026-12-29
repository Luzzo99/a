interface Speaker {
  /** They talk for minutes, as in a call. */
  isLong: boolean;
}
/** Who is talking now, or is about to. */
const talking = new Set<Speaker>();

/**
 * For whoever talks now and then: the function it returns says whether they are doing it, or that they are
 * for `ms` at most, when nobody will say that they have finished. What JARVIS says without having been asked
 * waits for them.
 */
export function newSpeaker({ isLong = false } = {}): (isTalking: boolean, ms?: number) => void {
  const me = { isLong };
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (isTalking, ms) => {
    clearTimeout(timer);
    if (!isTalking) return void talking.delete(me);
    talking.add(me);
    if (ms !== undefined) timer = setTimeout(() => talking.delete(me), ms);
  };
}

export const isFloorFree = (): boolean => talking.size === 0;
/** What JARVIS has to say would come when it is not news any more. */
export const isFloorHeld = (): boolean => [...talking].some(({ isLong }) => isLong);
