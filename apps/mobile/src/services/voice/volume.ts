import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { t } from '@/i18n';
import { showToast } from '@/stores/feedback';
import { isApplePhone } from '../device';
import { currentManners } from '../manners';

const KEY = 'volume-explained';
let explained = false;

/**
 * An iPhone may be in silent mode, and a page cannot know it nor be heard all the same, as the app is:
 * the first time JARVIS speaks by himself, he says in writing what to do.
 */
export async function explainVolume(): Promise<void> {
  if (explained || Platform.OS !== 'web' || !isApplePhone()) return;
  explained = true;
  try {
    if (await AsyncStorage.getItem(KEY)) return;
    await AsyncStorage.setItem(KEY, 'yes');
  } catch {
    // Nothing can be remembered here: once for every visit is still fine.
  }
  showToast(t('chat.cannotHear', currentManners()));
}
