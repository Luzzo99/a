import type { Deafness } from './ears';
import type { SoundListener } from './microphone';
import { openMicrophone } from './platform';

export type { SoundListener } from './microphone';

/** Browsers give the microphone only to pages opened with https, or on the same computer. */
export const hasMicrophone: boolean =
  globalThis.isSecureContext &&
  typeof AudioWorkletNode === 'function' &&
  !!navigator.mediaDevices?.getUserMedia;

/** All that is needed to understand a voice. */
const RATE = 16_000;

const WHY: Record<string, Deafness> = {
  NotAllowedError: 'refused',
  SecurityError: 'refused',
  NotFoundError: 'noMicrophone',
  OverconstrainedError: 'noMicrophone',
};

function sourceOf(stream: MediaStream): MediaStreamAudioSourceNode {
  const context = new AudioContext({ sampleRate: RATE });
  try {
    return context.createMediaStreamSource(stream);
  } catch {
    // Firefox wants the same rate as the microphone.
    void context.close();
    return new AudioContext().createMediaStreamSource(stream);
  }
}

export async function followMicrophone(
  { onSound, onEnd }: SoundListener,
  signal: AbortSignal,
): Promise<Deafness | null> {
  let stream: MediaStream;
  try {
    stream = await openMicrophone();
  } catch (error) {
    return WHY[(error as DOMException).name] ?? 'stuck';
  }
  const tracks = stream.getTracks();
  if (signal.aborted) {
    tracks.forEach((track) => track.stop());
    return null;
  }
  // Safari lets a page make sounds, and hear them, from when it has the microphone.
  const source = sourceOf(stream);
  const { context } = source;
  signal.addEventListener(
    'abort',
    () => {
      tracks.forEach((track) => track.stop());
      void (context as AudioContext).close();
    },
    { once: true },
  );
  for (const track of tracks) track.onended = onEnd;
  try {
    await context.audioWorklet.addModule('/microphone.js');
  } catch {
    return 'stuck';
  }
  if (signal.aborted) return null;
  const follower = new AudioWorkletNode(context, 'microphone', {
    channelCount: 1,
    channelCountMode: 'explicit',
  });
  follower.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
    if (!signal.aborted) onSound(data, context.sampleRate);
  };
  source.connect(follower);
  void (context as AudioContext).resume();
  return null;
}
