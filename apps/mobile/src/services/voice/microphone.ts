import { requireNativeModule } from 'expo';
import { setAudioModeAsync, type AudioStream } from 'expo-audio';
import type { Deafness } from './ears';
import { allowMicrophone } from './platform';

export interface SoundListener {
  /** A piece of what the microphone hears, from -1 to 1, with so many samples a second. */
  onSound: (sound: Float32Array, rate: number) => void;
  /** Somebody has taken the microphone away. */
  onEnd: () => void;
}

/** Whether the sound can be followed while it is recorded. */
export const hasMicrophone: boolean = true;

/** All that is needed to understand a voice. */
const RATE = 16_000;

/**
 * Follows the sound of the microphone until `signal` ends it, asking for the permission if need be.
 * Returns why it cannot be done, or null.
 */
export async function followMicrophone(
  { onSound }: SoundListener,
  signal: AbortSignal,
): Promise<Deafness | null> {
  if (!(await allowMicrophone())) return 'refused';
  if (signal.aborted) return null;
  // The library offers it only to the components.
  const audio = requireNativeModule<{ AudioStream: typeof AudioStream }>('ExpoAudio');
  const stream = new audio.AudioStream({ sampleRate: RATE, channels: 1, encoding: 'float32' });
  const close = () => {
    stream.stop();
    stream.release();
    // Without this the iPhone plays nothing any more.
    void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(
      () => undefined,
    );
  };
  stream.addListener('audioStreamBuffer', ({ data, sampleRate }) => {
    if (!signal.aborted) onSound(new Float32Array(data), sampleRate);
  });
  try {
    await stream.start();
  } catch {
    // During a phone call, for example.
    close();
    return 'stuck';
  }
  if (signal.aborted) close();
  else signal.addEventListener('abort', close, { once: true });
  return null;
}
