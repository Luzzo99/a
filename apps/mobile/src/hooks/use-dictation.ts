import { API } from '@jarvis/types';
import { RecordingPresets, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { useEffect, useRef, useState } from 'react';
import { formWithFile } from '@/services/files';
import { api } from '@/services/session';
import { stopSpeaking } from '@/services/speech';
import { allowMicrophone } from '@/services/voice/platform';
import { showError } from '@/stores/feedback';

const MAX_MS = 120_000;
/** Enough for speech, a tenth of the size of music. */
const FORMAT = {
  ...RecordingPresets.HIGH_QUALITY,
  sampleRate: 24_000,
  numberOfChannels: 1,
  bitRate: 48_000,
};

/** Records what the user says and turns it into text. */
export function useDictation(onText: (text: string) => void) {
  const recorder = useAudioRecorder(FORMAT);
  const [phase, setPhase] = useState<'idle' | 'recording' | 'transcribing'>('idle');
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
      if (text) onText(text);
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
  return { phase, toggle: () => void (phase === 'recording' ? stop() : start()) };
}
