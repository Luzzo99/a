import { makeMutable, withSequence, withTiming } from 'react-native-reanimated';

/** How loud a voice seems, from 0 to 1, for the nucleus. */
export const voiceLevel = makeMutable(0);

/** What the microphone hears. */
let last = 0;
export function rise(level: number): void {
  if (level === last) return;
  last = level;
  voiceLevel.set(withTiming(level, { duration: 90 }));
}

/** Where nobody tells how loud it is, every word is a beat. */
export const beat = (): void =>
  voiceLevel.set(
    withSequence(
      withTiming(0.4 + Math.random() * 0.4, { duration: 80 }),
      withTiming(0.12, { duration: 280 }),
    ),
  );

export function calm(): void {
  last = 0;
  voiceLevel.set(withTiming(0, { duration: 200 }));
}
