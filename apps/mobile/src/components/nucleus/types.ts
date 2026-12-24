import type { SharedValue } from 'react-native-reanimated';

export type NucleusMood = 'idle' | 'listening' | 'thinking' | 'speaking' | 'off';

export interface NucleusProps {
  size: number;
  mood?: NucleusMood;
  /** Loudness of the voice being heard, from 0 to 1. */
  level?: SharedValue<number>;
}

/** How lively the plasma is. */
export const ENERGY: Record<NucleusMood, number> = {
  idle: 0.15,
  listening: 0.35,
  thinking: 1,
  speaking: 0.7,
  off: 0,
};
export const OPACITY = (mood: NucleusMood) => (mood === 'off' ? 0.45 : 1);
