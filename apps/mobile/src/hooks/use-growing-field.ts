import { useRef, type RefObject } from 'react';
import type { TextInputInstance } from 'react-native';

/** The place for a field that is as tall as its text. On phones it is so by itself. */
export const useGrowingField = (_text: string | undefined): RefObject<TextInputInstance | null> =>
  useRef(null);
