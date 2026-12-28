import { Platform } from 'react-native';
import { t } from '@/i18n';
import { currentCapabilities } from '../capabilities';
import { isApplePhone } from '../device';
import { currentManners } from '../manners';
import type { Deafness } from './ears';

/** Which of the texts says why the user cannot be heard, and what they can do about it. */
export function deafnessKey(why: Deafness, isHosted: boolean) {
  // Inside claude.ai it is that page that gives the microphone.
  if (why === 'refused' && isHosted) return 'talk.problem.refusedHere';
  if (why === 'refused' && Platform.OS !== 'web') return 'voice.noMicrophone';
  // Only an iPhone has a setting for this.
  if (why === 'off' && !isApplePhone()) return 'talk.problem.broken';
  return `talk.problem.${why}` as const;
}

export const whyDeaf = (why: Deafness): string =>
  t(deafnessKey(why, currentCapabilities()?.standalone ?? false), currentManners());
