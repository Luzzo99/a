import type { NaturalVoiceName, OTHER_VOICES } from '@jarvis/types';

type Person = (typeof OTHER_VOICES)[number];

/** The people whose voices are in the file, in its order. */
export const PEOPLE: readonly Person[] = [
  'f1',
  'f2',
  'f3',
  'f4',
  'f5',
  'm1',
  'm2',
  'm3',
  'm4',
  'm5',
];

/** How much there is of each of them. The shares make one: below zero they take away. */
export type Blend = Readonly<Partial<Record<Person, number>>>;

export interface Recipe {
  sound: Blend;
  pace: Blend;
  /** Whether it goes through `electronic`. */
  isElectronic: boolean;
}

/**
 * The voice of JARVIS is nobody's. It is deep, composed and in no hurry: the calm ones together, with
 * less of what makes `m1` lively. The shares were chosen by measuring the pitch, how clean the sound
 * is, and how many words a recogniser of speech gets wrong.
 */
const JARVIS = { sound: { m2: 0.4, m3: 0.5, m5: 0.3, m1: -0.2 }, pace: { m2: 0.5, m5: 0.5 } };

export function recipeOf(voice: NaturalVoiceName): Recipe {
  if (voice === 'jarvis') return { ...JARVIS, isElectronic: true };
  if (voice === 'jarvis_plain') return { ...JARVIS, isElectronic: false };
  return { sound: { [voice]: 1 }, pace: { [voice]: 1 }, isElectronic: false };
}
