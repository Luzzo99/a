import { makeMutable, withSequence, withTiming } from 'react-native-reanimated';

/** How loud a voice seems, from 0 to 1, for the nucleus. Nobody tells it, so every word is a beat. */
export const voiceLevel = makeMutable(0);

export const beat = (): void =>
  voiceLevel.set(
    withSequence(
      withTiming(0.4 + Math.random() * 0.4, { duration: 80 }),
      withTiming(0.12, { duration: 280 }),
    ),
  );

export const calm = (): void => voiceLevel.set(withTiming(0, { duration: 200 }));
