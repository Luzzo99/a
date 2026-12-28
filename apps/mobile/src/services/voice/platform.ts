import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from 'expo-audio';
import { Linking, PermissionsAndroid, Platform } from 'react-native';
import InCallManager from 'react-native-incall-manager';
import { RTCPeerConnection as NativeConnection, mediaDevices } from 'react-native-webrtc';
import Logger from 'react-native-webrtc/lib/module/Logger';
import { t } from '@/i18n';
import { confirm } from '@/stores/feedback';
import { askSystem } from '../on-screen';

// The library writes what it does in the log of the phone, many times a second, even in the final app.
Logger.enable('');

// The library follows the interface of the browsers, but declares it with types of its own.
export const createConnection = () => new NativeConnection({}) as unknown as RTCPeerConnection;

/** Asks for the microphone. When the system won't ask again, offers to open its settings. */
export async function allowMicrophone(): Promise<boolean> {
  if ((await getRecordingPermissionsAsync()).granted) return true;
  const { granted, canAskAgain } = await askSystem(requestRecordingPermissionsAsync);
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
  await askSystem(() =>
    PermissionsAndroid.request('android.permission.BLUETOOTH_CONNECT').catch(() => undefined),
  );
}

export const openMicrophone = (): Promise<MediaStream> =>
  mediaDevices.getUserMedia({ audio: true }) as unknown as Promise<MediaStream>;

/** The library plays what it receives by itself. */
export const playRemote = (_stream: MediaStream): void => undefined;

/** Echo cancellation and loudspeaker, unless earphones are connected: as in a video call. */
export const startAudio = (): void => InCallManager.start({ media: 'video' });
export const stopAudio = (): void => InCallManager.stop();

/** Without a mouse there is a keyboard on the screen, with its microphone. */
export const hasMouse: boolean = false;

export const canChooseSpeaker: boolean = true;
/** Off means at the ear. On is never forced: the voice must not leave the earphones. */
export const setSpeaker = (on: boolean): void =>
  // The types of the library leave out its third choice, the route of the system.
  InCallManager.setForceSpeakerphoneOn(on ? (undefined as never) : false);
