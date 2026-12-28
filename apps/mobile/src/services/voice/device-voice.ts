import AsyncStorage from '@react-native-async-storage/async-storage';
import { getAvailableVoicesAsync, type Voice } from 'expo-speech';
import { create } from 'zustand';

const KEY = 'device-voice';

/** The voices chosen on this device, by language. Another device has other voices. */
export const useDeviceVoice = create<{ chosen: Record<string, string> }>(() => ({ chosen: {} }));

export async function loadDeviceVoice(): Promise<void> {
  const stored = await AsyncStorage.getItem(KEY);
  if (stored) useDeviceVoice.setState({ chosen: JSON.parse(stored) as Record<string, string> });
}

/** Null leaves the choice to the system, which knows the one the user prefers. */
export async function chooseDeviceVoice(language: string, id: string | null): Promise<void> {
  const { [language]: _, ...others } = useDeviceVoice.getState().chosen;
  const chosen = id ? { ...others, [language]: id } : others;
  useDeviceVoice.setState({ chosen });
  await AsyncStorage.setItem(KEY, JSON.stringify(chosen));
}

export const chosenVoice = (language: string): string | undefined =>
  useDeviceVoice.getState().chosen[language];

/** Those of this device that speak a language, the best ones first. */
export async function voicesFor(language: string): Promise<Voice[]> {
  const spoken = language.slice(0, 2);
  // Browsers and iPhones say so only in the names.
  const better = ({ identifier, name }: Voice) =>
    /enhanced|premium|migliorat/i.test(`${identifier} ${name}`) ? 0 : 1;
  return (await getAvailableVoicesAsync())
    .filter((voice) => voice.language.slice(0, 2) === spoken)
    .sort((a, b) => better(a) - better(b) || a.name.localeCompare(b.name));
}
