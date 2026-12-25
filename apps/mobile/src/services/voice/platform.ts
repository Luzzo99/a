import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from 'expo-audio';
import { AppState, Linking, PermissionsAndroid, Platform } from 'react-native';
import InCallManager from 'react-native-incall-manager';
import { RTCPeerConnection as NativeConnection, mediaDevices } from 'react-native-webrtc';
import { t } from '@/i18n';
import { confirm } from '@/stores/feedback';

// The library follows the interface of the browsers, but declares it with types of its own.
export const createConnection = () => new NativeConnection({}) as unknown as RTCPeerConnection;

/** Asks for the microphone. When the system won't ask again, offers to open its settings. */
export async function allowMicrophone(): Promise<boolean> {
  if ((await getRecordingPermissionsAsync()).granted) return true;
  const { granted, canAskAgain } = await requestRecordingPermissionsAsync();
  await backOnScreen();
  if (granted || canAskAgain) return granted;
  const open = await confirm({
    title: t('voice.title'),
    message: t('voice.noMicrophone'),
    action: t('voice.openSettings'),
  });
  if (open) await Linking.openSettings();
  return false;
}

/** Recent versions of Android ask before a call can use wireless earphones. A no is fine too. */
export async function allowEarphones(): Promise<void> {
  if (Platform.OS !== 'android' || Platform.Version < 31) return;
  await PermissionsAndroid.request('android.permission.BLUETOOTH_CONNECT').catch(() => undefined);
  await backOnScreen();
}

/** While Android asks something, the app is in the background for it. */
function backOnScreen(): Promise<void> {
  return new Promise((resolve) => {
    if (AppState.currentState !== 'background') return resolve();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      subscription.remove();
      resolve();
    });
  });
}

export const openMicrophone = (): Promise<MediaStream> =>
  mediaDevices.getUserMedia({ audio: true }) as unknown as Promise<MediaStream>;

/** The library plays what it receives by itself. */
export const playRemote = (_stream: MediaStream): void => undefined;

/** Echo cancellation and loudspeaker, unless earphones are connected: as in a video call. */
export const startAudio = (): void => InCallManager.start({ media: 'video' });
export const stopAudio = (): void => InCallManager.stop();

export const canChooseSpeaker: boolean = true;
/** Off means at the ear. On is never forced: the voice must not leave the earphones. */
export const setSpeaker = (on: boolean): void =>
  // The types of the library leave out its third choice, the route of the system.
  InCallManager.setForceSpeakerphoneOn(on ? (undefined as never) : false);
