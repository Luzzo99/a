import type { Ears, EarsListener } from './ears';

/** Phones do not lend their own recognition: they have it only in the microphone of the keyboard. */
export const browserCanHear: boolean = false;

export function openBrowserEars(_language: string, _listener: EarsListener): Ears {
  throw new Error('This app is not in a browser');
}
