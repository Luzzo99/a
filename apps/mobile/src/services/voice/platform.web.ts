import { t } from '@/i18n';
import { UserError } from '../errors';

/** Browsers lend the microphone only to pages opened with https, or on the same computer. */
export function requireSecureAddress(): void {
  if (!window.isSecureContext) throw new UserError(t('voice.needsHttps'));
}

export const createConnection = () => new RTCPeerConnection();

export async function openMicrophone(): Promise<MediaStream> {
  requireSecureAddress();
  return navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
}

let output: HTMLAudioElement | null = null;

export function playRemote(stream: MediaStream): void {
  output = new Audio();
  output.srcObject = stream;
  void output.play().catch(() => undefined);
}

export const startAudio = (): void => undefined;
export function stopAudio(): void {
  if (output) output.srcObject = null;
  output = null;
}

/** The browser follows the choice of the operating system. */
export const canChooseSpeaker = false;
export const setSpeaker = (_on: boolean): void => undefined;
