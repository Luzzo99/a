import { API, type VoiceName } from '@jarvis/types';
import { setAudioModeAsync } from 'expo-audio';
import * as SystemSpeech from 'expo-speech';
import { marked, type Token } from 'marked';
import { create } from 'zustand';
import { i18n, t } from '@/i18n';
import { showError } from '@/stores/feedback';
import { UserError } from './errors';
import { api, onSessionEnd } from './session';
import { playSound, prepareSound } from './sound';

/** Longest text the server reads aloud. */
const MAX_LENGTH = 4_000;

/** The message being read, if there is one. */
export const useSpeech = create<{ messageId: string | null }>(() => ({ messageId: null }));

let stopSound: (() => void) | null = null;

export function stopSpeaking(): void {
  useSpeech.setState({ messageId: null });
  stopSound?.();
  stopSound = null;
  void SystemSpeech.stop();
}
onSessionEnd(stopSpeaking);

/** The words of a formatted answer, without the signs that nobody would read aloud. */
export function spokenText(markdown: string): string {
  const read = (tokens: Token[] | undefined): string =>
    (tokens ?? [])
      .map((token): string => {
        switch (token.type) {
          case 'code':
          case 'hr':
          case 'html':
          case 'space':
            return '';
          case 'list':
            return (token.items as Token[]).map((item) => `${read([item])}\n`).join('');
          case 'table':
            return '';
          case 'paragraph':
          case 'heading':
          case 'blockquote':
            return `${read(token.tokens)}\n`;
          case 'br':
            return '\n';
          default:
            return 'tokens' in token && token.tokens
              ? read(token.tokens)
              : 'text' in token
                ? String(token.text)
                : '';
        }
      })
      .join('');
  return read(marked.lexer(markdown))
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** Reads a message with the voice of the server, or with the one of the phone when it has none. */
export async function speak(
  messageId: string,
  markdown: string,
  { serverVoice, speed, voice }: { serverVoice: boolean; speed: number; voice?: VoiceName },
): Promise<void> {
  stopSpeaking();
  const text = spokenText(markdown).slice(0, MAX_LENGTH);
  if (!text) return;
  prepareSound();
  useSpeech.setState({ messageId });
  const isCurrent = () => useSpeech.getState().messageId === messageId;
  const finish = () => {
    if (isCurrent()) stopSpeaking();
  };
  if (!serverVoice) {
    SystemSpeech.speak(text, {
      language: i18n.language === 'en' ? 'en-US' : 'it-IT',
      rate: speed,
      onDone: finish,
      onStopped: finish,
      onError: finish,
    });
    return;
  }
  try {
    const { data, mimeType } = await api.download(API.speak, {
      body: { text, ...(voice ? { voice } : {}) },
    });
    await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false });
    if (!isCurrent()) return;
    stopSound = playSound(data, mimeType, (error) => {
      if (!isCurrent()) return;
      stopSpeaking();
      if (error) showError(new UserError(t('chat.notRead')));
    });
  } catch (error) {
    finish();
    showError(error);
  }
}
