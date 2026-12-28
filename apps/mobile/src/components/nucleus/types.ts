import type { SharedValue } from 'react-native-reanimated';

export type NucleusMood = 'idle' | 'listening' | 'thinking' | 'speaking' | 'asking' | 'off';

export interface NucleusProps {
  size: number;
  mood?: NucleusMood;
  /** Loudness of the voice being heard, from 0 to 1. */
  level?: SharedValue<number>;
  /** It lights up from the inside out, the first time it is seen. */
  opens?: boolean;
}

/** The second of the drawing at which it begins, and at which it stays for who wants no motion. */
export const START = 14;
/** How long it takes to light up. */
export const OPENING_MS = 1_500;

/** How lively the plasma is, and how fast the rings turn. */
export const ENERGY: Record<NucleusMood, number> = {
  idle: 0.15,
  listening: 0.35,
  thinking: 1,
  speaking: 0.7,
  asking: 0.3,
  off: 0,
};
/** It turns amber while it waits for a person. */
export const WARMTH = (mood: NucleusMood) => (mood === 'asking' ? 1 : 0);
export const OPACITY = (mood: NucleusMood) => (mood === 'off' ? 0.45 : 1);
