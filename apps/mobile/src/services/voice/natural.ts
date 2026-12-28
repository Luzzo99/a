import { DEFAULT_NATURAL_VOICE } from '@jarvis/shared';
import { API } from '@jarvis/types';
import { router } from 'expo-router';
import { t } from '@/i18n';
import { showError, showToast } from '@/stores/feedback';
import { readCapabilitiesAgain } from '../capabilities';
import { currentManners } from '../manners';
import { call, keyOf, queryClient, refresh } from '../query';
import { currentSettings, saveSettings } from '../settings';
import { prepareVoice, speak, useSpeech } from '../speech';

const KEY = keyOf(API.getNaturalVoice);

/** Who has asked for it here wants to hear it: the other devices of the user stay silent. */
let isAwaited = false;

/** Asks for the natural voices. To be called while the user presses: they will speak by themselves. */
export async function fetchNaturalVoice(): Promise<void> {
  prepareVoice(false, DEFAULT_NATURAL_VOICE);
  isAwaited = true;
  try {
    queryClient.setQueryData(KEY, await call(API.fetchNaturalVoice));
  } catch (error) {
    isAwaited = false;
    showError(error);
    return;
  }
  // Who had preferred the voice of the device to the others has changed their mind.
  if (currentSettings().voice.voice === 'device') {
    await saveSettings({ voice: { voice: DEFAULT_NATURAL_VOICE } });
  }
}

/** Also while they are arriving. */
export async function removeNaturalVoice(): Promise<void> {
  isAwaited = false;
  try {
    const without = await call(API.removeNaturalVoice);
    // The page puts them in another place when they are not here: both things change together.
    await readCapabilitiesAgain();
    queryClient.setQueryData(KEY, without);
  } catch (error) {
    showError(error);
  }
}

/** The natural voices are coming, have come or have gone, or could not come. */
export async function onVoiceChanged(): Promise<void> {
  refresh(API.listSuggestions);
  // Is anybody looking at them? Then they see by themselves why they have not come.
  const isShown = queryClient.getQueryCache().find({ queryKey: KEY })?.isActive() ?? false;
  const [voice] = await Promise.all([call(API.getNaturalVoice), readCapabilitiesAgain()]);
  queryClient.setQueryData(KEY, voice);
  if (!isAwaited || voice.state === 'arriving') return;
  isAwaited = false;
  if (voice.state === 'absent') {
    if (!voice.problem || isShown) return;
    showToast(voice.problem, { tone: 'error', onPress: () => router.push('/settings/voice') });
  } else if (currentSettings().voice.speakReplies && !useSpeech.getState().messageId) {
    speak('voice-new', t('voiceSettings.natural.here', currentManners()));
  }
}
