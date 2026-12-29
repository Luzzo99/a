import { DEFAULT_NATURAL_VOICE } from '@jarvis/shared';
import { API, type OwnModelName } from '@jarvis/types';
import { router } from 'expo-router';
import { t } from '@/i18n';
import { showError, showToast } from '@/stores/feedback';
import { readCapabilitiesAgain } from '../capabilities';
import { currentManners } from '../manners';
import { call, keyOf, queryClient, refresh } from '../query';
import { currentSettings, saveSettings } from '../settings';
import { prepareVoice, speak, useSpeech } from '../speech';
import { isFloorFree } from './floor';

const inputOf = (model: OwnModelName) => ({ params: { model } });
const keyFor = (model: OwnModelName) => keyOf(API.getOwnModel, inputOf(model));

/** Who has asked for one here wants to know how it goes: the other devices of the user stay silent. */
const awaited = new Set<OwnModelName>();

/**
 * Asks for the natural voices, or for private listening. To be called while the user presses: the voices
 * will speak by themselves.
 */
export async function fetchOwnModel(model: OwnModelName): Promise<void> {
  if (model === 'voice') prepareVoice(false, DEFAULT_NATURAL_VOICE);
  awaited.add(model);
  try {
    queryClient.setQueryData(keyFor(model), await call(API.fetchOwnModel, inputOf(model)));
  } catch (error) {
    awaited.delete(model);
    showError(error);
    return;
  }
  // Who had preferred the voice of the device to the others has changed their mind.
  if (model === 'voice' && currentSettings().voice.voice === 'device') {
    await saveSettings({ voice: { voice: DEFAULT_NATURAL_VOICE } });
  }
}

/** Also while it is arriving. */
export async function removeOwnModel(model: OwnModelName): Promise<void> {
  awaited.delete(model);
  try {
    const without = await call(API.removeOwnModel, inputOf(model));
    // The page puts it in another place when it is not here: both things change together.
    await readCapabilitiesAgain();
    queryClient.setQueryData(keyFor(model), without);
  } catch (error) {
    showError(error);
  }
}

/** It is coming, has come or has gone, or could not come. */
export async function onOwnModelChanged(model: OwnModelName): Promise<void> {
  refresh(API.listSuggestions);
  const key = keyFor(model);
  // Is anybody looking at it? Then they see by themselves why it has not come.
  const isShown = queryClient.getQueryCache().find({ queryKey: key })?.isActive() ?? false;
  const [now] = await Promise.all([call(API.getOwnModel, inputOf(model)), readCapabilitiesAgain()]);
  queryClient.setQueryData(key, now);
  if (now.state === 'arriving' || !awaited.delete(model)) return;
  if (now.state === 'absent') {
    const open = () => router.push('/settings/voice');
    if (now.problem && !isShown) showToast(now.problem, { tone: 'error', onPress: open });
    return;
  }
  const words = t(
    `voiceSettings.${model === 'ears' ? 'private' : 'natural'}.here`,
    currentManners(),
  );
  const isFree = isFloorFree() && !useSpeech.getState().messageId;
  if (model === 'voice' && currentSettings().voice.speakReplies && isFree) {
    speak('voice-new', words, { kind: 'remark' });
  } else {
    showToast(words, { tone: 'success' });
  }
}
