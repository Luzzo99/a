export const createConnection = () => new RTCPeerConnection();

export const openMicrophone = (): Promise<MediaStream> =>
  navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });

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
