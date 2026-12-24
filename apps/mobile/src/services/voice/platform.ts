import { requestRecordingPermissionsAsync } from 'expo-audio';
import { Linking } from 'react-native';
import InCallManager from 'react-native-incall-manager';
import { RTCPeerConnection as NativeConnection, mediaDevices } from 'react-native-webrtc';
import { t } from '@/i18n';
import { confirm } from '@/stores/feedback';

// The library follows the interface of the browsers, but declares it with types of its own.
export const createConnection = () => new NativeConnection({}) as unknown as RTCPeerConnection;

/** Asks for the microphone. When the system won't ask again, offers to open its settings. */
export async function allowMicrophone(): Promise<boolean> {
  const { granted, canAskAgain } = await requestRecordingPermissionsAsync();
  if (granted || canAskAgain) return granted;
  const open = await confirm({
    title: t('voice.title'),
    message: t('voice.noMicrophone'),
    action: t('voice.openSettings'),
  });
  if (open) await Linking.openSettings();
  return false;
}

export const openMicrophone = () =>
  mediaDevices.getUserMedia({ audio: true }) as unknown as Promise<MediaStream>;

/** The library plays what it receives by itself. */
export const playRemote = (_stream: MediaStream): void => undefined;

/** Echo cancellation and loudspeaker, as in a phone call. */
export function startAudio(): void {
  InCallManager.start({ media: 'audio' });
  setSpeaker(true);
}
export const stopAudio = (): void => InCallManager.stop();

export const canChooseSpeaker: boolean = true;
export const setSpeaker = (on: boolean): void => InCallManager.setForceSpeakerphoneOn(on);
