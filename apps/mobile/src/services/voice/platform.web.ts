import { t } from '@/i18n';
import { UserError } from '../errors';

/**
 * The browser asks by itself when the recording starts, but only on pages opened with https or on
 * the same computer.
 */
export async function allowMicrophone(): Promise<boolean> {
  if (!window.isSecureContext) throw new UserError(t('voice.needsHttps'));
  return true;
}

export const allowEarphones = async (): Promise<void> => undefined;

export const createConnection = () => new RTCPeerConnection();

export async function openMicrophone(): Promise<MediaStream> {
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

/** Without a mouse there is a keyboard on the screen, with its microphone. */
export const hasMouse = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

/** The browser follows the choice of the operating system. */
export const canChooseSpeaker = false;
export const setSpeaker = (_on: boolean): void => undefined;
