import { API } from '@jarvis/types';
import { RecordingPresets, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { voiceLanguage } from '@/i18n';
import { useCapabilities } from '@/services/capabilities';
import { formWithFile } from '@/services/files';
import { systemIsAsking } from '@/services/on-screen';
import { api } from '@/services/session';
import { stopSpeaking } from '@/services/speech';
import { whyDeaf } from '@/services/voice/deafness';
import { openEars, useCanHear, useOwnEars, type Ears } from '@/services/voice/ears';
import { allowMicrophone } from '@/services/voice/platform';
import { showError, showToast } from '@/stores/feedback';

/** How a text being written changes, whatever it has become meanwhile. */
type Change = (now: string) => string;

export interface Dictation {
  /** Where it is false only the keyboard of the phone, if there is one, can write what is said. */
  available: boolean;
  phase: 'idle' | 'recording' | 'transcribing';
  toggle: () => void;
  /** Who goes on by hand has finished talking. */
  stop: () => void;
}

/**
 * Adds to a text what the user says: with a service, once they have finished, or with the ears of JARVIS or
 * of the browser, while they are talking. `between` divides what was already there from the rest.
 */
export function useDictation(setText: (change: Change) => void, between = ' '): Dictation {
  const speech = useCapabilities()?.speech ?? false;
  const hasOwnEars = useOwnEars();
  const recorder = useRecorder(setText, between);
  const ears = useEars(setText, between);
  return speech && !hasOwnEars ? recorder : ears;
}

const joined = (text: string, words: string, between: string): string =>
  [text.trimEnd(), words].filter(Boolean).join(between);

const MAX_MS = 120_000;
/** Enough for speech, a tenth of the size of music. */
const FORMAT = {
  ...RecordingPresets.HIGH_QUALITY,
  sampleRate: 24_000,
  numberOfChannels: 1,
  bitRate: 48_000,
};

function useRecorder(setText: (change: Change) => void, between: string): Dictation {
  const recorder = useAudioRecorder(FORMAT);
  const [phase, setPhase] = useState<Dictation['phase']>('idle');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const stop = async () => {
    clearTimeout(timer.current);
    setPhase('transcribing');
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      if (!recorder.uri) return;
      const form = await formWithFile(recorder.uri, 'voce.webm');
      const { text } = await api.upload(API.transcribe, form);
      if (text) setText((now) => joined(now, text, between));
    } catch (error) {
      showError(error);
    } finally {
      setPhase('idle');
    }
  };
  const start = async () => {
    try {
      stopSpeaking();
      if (!(await allowMicrophone())) return;
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setPhase('recording');
      timer.current = setTimeout(() => void stop(), MAX_MS);
    } catch (error) {
      setPhase('idle');
      showError(error);
    }
  };
  return {
    available: true,
    phase,
    toggle: () => void (phase === 'recording' ? stop() : start()),
    // What was recorded is still to be written: it follows what is added by hand.
    stop: () => undefined,
  };
}

/** Who is silent for this long has finished. */
const SILENCE_MS = 30_000;

function useEars(setText: (change: Change) => void, between: string): Dictation {
  const available = useCanHear();
  const [phase, setPhase] = useState<Dictation['phase']>('idle');
  const ears = useRef<Ears>(null);
  const silence = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stop = useCallback(() => {
    clearTimeout(silence.current);
    ears.current?.close();
    ears.current = null;
    setPhase('idle');
  }, []);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active' && !systemIsAsking()) stop();
    });
    return () => {
      subscription.remove();
      stop();
    };
  }, [stop]);

  const isFinishing = useRef(false);
  const finish = () => {
    if (!ears.current?.finish()) return stop();
    clearTimeout(silence.current);
    isFinishing.current = true;
    setPhase('transcribing');
  };
  const start = () => {
    /** The words are told all together each time: the new ones take the place of the last ones. */
    let last = '';
    isFinishing.current = false;
    const wait = () => {
      clearTimeout(silence.current);
      silence.current = setTimeout(stop, SILENCE_MS);
    };
    stopSpeaking();
    setPhase('recording');
    wait();
    ears.current = openEars(voiceLanguage(), {
      onOpen: () => undefined,
      onWords: (words) => {
        if (isFinishing.current) stop();
        if (words === last) return;
        if (!isFinishing.current) wait();
        const before = last;
        last = words;
        setText((now) => {
          const text = now.endsWith(before) ? now.slice(0, now.length - before.length) : now;
          return joined(text, words, between);
        });
      },
      onClose: (why) => {
        stop();
        if (why) showToast(whyDeaf(why), { tone: 'error' });
      },
    });
  };
  return {
    available,
    phase,
    toggle: () => (phase === 'idle' ? start() : finish()),
    stop,
  };
}
