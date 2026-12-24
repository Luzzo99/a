import InCallManager from 'react-native-incall-manager';
import { RTCPeerConnection as NativeConnection, mediaDevices } from 'react-native-webrtc';

// The library follows the interface of the browsers, but declares it with types of its own.
export const createConnection = () => new NativeConnection({}) as unknown as RTCPeerConnection;

export const requireSecureAddress = (): void => undefined;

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
