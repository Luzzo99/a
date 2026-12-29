import type { ServerCapabilities } from '@jarvis/types';
import { currentCapabilities, useCapabilities } from '../capabilities';
import { browserCanHear, openBrowserEars } from './browser-ears';
import { hasMicrophone } from './microphone';
import { openOwnEars } from './own-ears';

/** Why the user cannot be heard. */
export type Deafness =
  /** The microphone was not given: by the user, or by what shows this page. */
  | 'refused'
  /** The phone keeps its own recognition from this page, or has it switched off. */
  | 'off'
  | 'noMicrophone'
  /** The recognition of the browser cannot reach who turns the voice into words. */
  | 'offline'
  /** The recognition of the browser ends as soon as it begins, and does not say why. */
  | 'broken'
  /** The server of JARVIS does not answer: it is there that the voice is understood. */
  | 'unreachable'
  /** The microphone gives no sound, or JARVIS does not manage to understand it. */
  | 'stuck';

export interface EarsListener {
  onOpen: () => void;
  /**
   * Something that may be a voice has begun, or all its words are about to be told. The ears of a browser
   * tell nothing of this.
   */
  onVoice?: (isSpeaking: boolean) => void;
  /**
   * All that was heard since the ears were opened, or since they were told to forget. The words may
   * still change until they are `settled`: then nobody has spoken any more for `quietMs`.
   */
  onWords: (words: string, settled: boolean, quietMs?: number) => void;
  /** They have closed by themselves. Null when nobody was speaking. */
  onClose: (why: Deafness | null) => void;
}

export interface Ears {
  /** What was heard has been used: what follows is something else. */
  forget: () => void;
  /**
   * The user has nothing to add. Returns whether something is still to be understood: it will be told at
   * once, also when it was only a noise. `forGood` when nobody will be listened to after that.
   */
  finish: (forGood?: boolean) => boolean;
  close: () => void;
}

/** Whether JARVIS turns the voice into words by himself, on the computer where he is. */
const understands = (server: ServerCapabilities | undefined): boolean =>
  hasMicrophone && server?.ears === 'ready';
export const useOwnEars = (): boolean => understands(useCapabilities());

export const canHear = (): boolean => browserCanHear || understands(currentCapabilities());
export const useCanHear = (): boolean => useOwnEars() || browserCanHear;

/** Listens to the user. To be called while they press something, at least the first time. */
export const openEars = (language: string, listener: EarsListener): Ears =>
  understands(currentCapabilities()) ? openOwnEars(listener) : openBrowserEars(language, listener);
