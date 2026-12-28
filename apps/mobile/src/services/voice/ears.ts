/** Why the user cannot be heard. */
export type Deafness =
  /** The microphone was not given: by the user, or by what shows this page. */
  | 'refused'
  /** The phone keeps its own recognition from this page, or has it switched off. */
  | 'off'
  | 'noMicrophone'
  /** Who turns the voice into words cannot be reached. */
  | 'offline'
  /** It ends as soon as it begins, and does not say why. */
  | 'broken';

export interface EarsListener {
  onOpen: () => void;
  /**
   * All that was heard since the ears were opened, or since they were told to forget. The words may
   * still change until they are `settled`.
   */
  onWords: (words: string, settled: boolean) => void;
  /** They have closed by themselves. Null when nobody was speaking. */
  onClose: (why: Deafness | null) => void;
}

export interface Ears {
  /** What was heard has been used: what follows is something else. */
  forget: () => void;
  close: () => void;
}

/** Phones still have only the microphone of the keyboard. In a browser it is the browser that listens. */
export const canHear: boolean = false;

export function openEars(_language: string, _listener: EarsListener): Ears {
  throw new Error('This app has no ears');
}
