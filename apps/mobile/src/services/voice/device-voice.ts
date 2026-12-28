import AsyncStorage from '@react-native-async-storage/async-storage';
import { getAvailableVoicesAsync, type Voice } from 'expo-speech';
import { create } from 'zustand';

const KEY = 'device-voice';

/** The languages JARVIS can be read in, as the voices call them. */
const LANGUAGES = ['it-IT', 'en-US'] as const;

/**
 * Those that suit JARVIS on the various systems. The system would choose a woman for Italian, and what
 * comes with it that is not in this list sounds like a machine.
 */
const SUITED = /\b(?:luca|cosimo|diego|giuseppe|daniel|arthur|george|ryan)\b/i;

interface DeviceVoices {
  /** The voices chosen on this device, by language. Another device has other voices. */
  chosen: Record<string, string>;
  /** The ones for who has not chosen: those of the system, where there is nothing here. */
  suited: Partial<Record<string, Voice>>;
}
export const useDeviceVoice = create<DeviceVoices>(() => ({ chosen: {}, suited: {} }));

/** Whether a voice speaks without sending the words to somebody else. */
const isLocal = (voice: Voice) => !('localService' in voice) || voice.localService !== false;
// Browsers and iPhones say so only in the names.
const isBetter = ({ identifier, name }: Voice) =>
  /enhanced|premium|migliorat|natural/i.test(`${identifier} ${name}`);

/** Those of a list that speak a language, the best ones first. */
const speaking = (voices: Voice[], language: string): Voice[] =>
  voices
    .filter((voice) => voice.language.slice(0, 2) === language.slice(0, 2))
    .sort((a, b) => Number(isBetter(b)) - Number(isBetter(a)) || a.name.localeCompare(b.name));

export async function loadDeviceVoice(): Promise<void> {
  const stored = await AsyncStorage.getItem(KEY);
  if (stored) useDeviceVoice.setState({ chosen: JSON.parse(stored) as Record<string, string> });
  const voices = await getAvailableVoicesAsync();
  const ids = new Set(voices.map(({ identifier }) => identifier));
  const local = voices.filter(isLocal);
  useDeviceVoice.setState(({ chosen }) => ({
    // In the place of one that is not there any more, a browser takes the first it has, in any language.
    chosen: Object.fromEntries(Object.entries(chosen).filter(([, id]) => ids.has(id))),
    suited: Object.fromEntries(
      LANGUAGES.map((language) => [
        language,
        speaking(local, language).find(({ name }) => SUITED.test(name)),
      ]),
    ),
  }));
}

/** Null leaves the choice to JARVIS, or to the system. */
export async function chooseDeviceVoice(language: string, id: string | null): Promise<void> {
  const { [language]: _, ...others } = useDeviceVoice.getState().chosen;
  const chosen = id ? { ...others, [language]: id } : others;
  useDeviceVoice.setState({ chosen });
  await AsyncStorage.setItem(KEY, JSON.stringify(chosen));
}

/** The voice to use for a language. Without one the system uses the one the user prefers. */
export function voiceOf(language: string): string | undefined {
  const { chosen, suited } = useDeviceVoice.getState();
  return chosen[language] ?? suited[language]?.identifier;
}

/** Those of this device that speak a language, the best ones first. */
export const voicesFor = async (language: string): Promise<Voice[]> =>
  speaking(await getAvailableVoicesAsync(), language);
