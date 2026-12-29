import { API } from '@jarvis/types';
import { RecordingPresets, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { voiceLanguage } from '@/i18n';
import { useCapabilities } from '@/services/capabilities';
import { formWithFile } from '@/services/files';
import { systemIsAsking } from '@/services/on-screen';
import { api } from '@/services/session';
import { stopSpeaking } from '@/services/speech';
import { whyDeaf } from '@/services/voice/deafness';
import { openEars, useCanHear, useOwnEars, type Ears } from '@/services/voice/ears';
import { newSpeaker } from '@/services/voice/floor';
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
  /**
   * The text is about to be used. Returns whether what was said last is still to be written: `then` is
   * called when it has been, and never if it could not be understood.
   */
  finish: (then: () => void) => boolean;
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
  const dictation = speech && !hasOwnEars ? recorder : ears;
  const [isDictating] = useState(newSpeaker);
  const isOpen = dictation.phase !== 'idle';
  useEffect(() => {
    isDictating(isOpen);
    return () => isDictating(false);
  }, [isDictating, isOpen]);
  return dictation;
}

const joined = (text: string, words: string, between: string): string =>
  [text.trimEnd(), words].filter(Boolean).join(between);

/** Under another page, or while the app is not seen, nobody would know that the microphone is open. */
function useWhenLeft(leave: () => void): void {
  const onLeave = useEffectEvent(leave);
  const isHere = useIsFocused();
  useEffect(() => {
    if (!isHere) onLeave();
  }, [isHere]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active' && !systemIsAsking()) onLeave();
    });
    return () => subscription.remove();
  }, []);
}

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
  const next = useRef<() => void>(undefined);
  const [isOpening] = useState(newSpeaker);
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
      next.current?.();
    } catch (error) {
      showError(error);
    } finally {
      next.current = undefined;
      setPhase('idle');
    }
  };
  useWhenLeft(() => {
    if (phase === 'recording') void stop();
  });
  const start = async () => {
    // It takes a while, above all where the user has to allow it: JARVIS would be heard in the recording.
    isOpening(true);
    try {
      stopSpeaking();
      if (!(await allowMicrophone())) return;
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      // An answer may have begun meanwhile.
      stopSpeaking();
      recorder.record();
      setPhase('recording');
      timer.current = setTimeout(() => void stop(), MAX_MS);
    } catch (error) {
      setPhase('idle');
      showError(error);
    } finally {
      isOpening(false);
    }
  };
  return {
    available: true,
    phase,
    toggle: () => void (phase === 'recording' ? stop() : start()),
    // What was recorded is still to be written: it follows what is added by hand.
    stop: () => undefined,
    finish(then) {
      if (phase === 'idle') return false;
      next.current = then;
      if (phase === 'recording') void stop();
      return true;
    },
  };
}

/** Who is silent for this long has finished. */
const SILENCE_MS = 30_000;
/** Who speaks without stopping is understood a part at a time, and a slow computer takes its time. */
const VOICE_MS = 75_000;

function useEars(setText: (change: Change) => void, between: string): Dictation {
  const available = useCanHear();
  const [phase, setPhase] = useState<Dictation['phase']>('idle');
  const ears = useRef<Ears>(null);
  const silence = useRef<ReturnType<typeof setTimeout>>(undefined);
  const isFinishing = useRef(false);
  const next = useRef<() => void>(undefined);
  const stop = useCallback(() => {
    clearTimeout(silence.current);
    ears.current?.close();
    ears.current = null;
    isFinishing.current = false;
    next.current = undefined;
    setPhase('idle');
  }, []);
  useEffect(() => stop, [stop]);

  /** Returns whether the last words are still to come. */
  const finish = (then?: () => void): boolean => {
    if (!isFinishing.current) {
      if (!ears.current?.finish(true)) {
        stop();
        return false;
      }
      clearTimeout(silence.current);
      isFinishing.current = true;
      setPhase('transcribing');
    }
    next.current = then ?? next.current;
    return true;
  };
  useWhenLeft(finish);
  const start = () => {
    /** The words are told all together each time: the new ones take the place of the last ones. */
    let last = '';
    let isVoice = false;
    const wait = () => {
      clearTimeout(silence.current);
      silence.current = setTimeout(finish, isVoice ? VOICE_MS : SILENCE_MS);
    };
    stopSpeaking();
    setPhase('recording');
    wait();
    ears.current = openEars(voiceLanguage(), {
      onOpen: () => undefined,
      onVoice: (isSpeaking) => {
        isVoice = isSpeaking;
        if (!isFinishing.current) wait();
      },
      onWords: (words, settled) => {
        const before = last;
        last = words;
        if (words !== before) {
          if (!isFinishing.current) wait();
          setText((now) => {
            const text = now.endsWith(before) ? now.slice(0, now.length - before.length) : now;
            return joined(text, words, between);
          });
        }
        if (!isFinishing.current || !settled) return;
        const then = next.current;
        stop();
        then?.();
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
    toggle: () => void (phase === 'idle' ? start() : finish()),
    stop,
    finish,
  };
}
