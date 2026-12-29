import type { ServerCapabilities } from '@jarvis/types';
import { Platform } from 'react-native';
import { t } from '@/i18n';
import { currentCapabilities } from '../capabilities';
import { isApplePhone } from '../device';
import { currentManners } from '../manners';
import type { Deafness } from './ears';
import { hasMouse } from './platform';

type Key = 'voice.noMicrophone' | `talk.problem.${Deafness | 'refusedHere' | 'own' | 'keyboard'}`;

/** The texts that say, one after the other, why the user cannot be heard and what they can do about it. */
export function deafnessKeys(why: Deafness, server: ServerCapabilities | undefined): Key[] {
  if (why === 'refused') {
    // Inside claude.ai it is that page that gives the microphone.
    if (server?.standalone) return ['talk.problem.refusedHere'];
    return [Platform.OS === 'web' ? 'talk.problem.refused' : 'voice.noMicrophone'];
  }
  if (why === 'off' && isApplePhone()) {
    const hasMore = server?.ears === 'absent';
    return hasMore ? ['talk.problem.off', 'talk.problem.own'] : ['talk.problem.off'];
  }
  // Only an iPhone has a setting for this.
  const text = why === 'off' ? 'broken' : why;
  // The keyboard of a computer has no microphone.
  const canDictate = !hasMouse && (text === 'broken' || text === 'stuck');
  return canDictate ? [`talk.problem.${text}`, 'talk.problem.keyboard'] : [`talk.problem.${text}`];
}

export const whyDeaf = (why: Deafness): string =>
  deafnessKeys(why, currentCapabilities())
    .map((key) => t(key, currentManners()))
    .join(' ');
