import type { RefObject } from 'react';
import type { TextInputInstance } from 'react-native';
import type { PickedFile } from '@/services/picker';

/** On a phone only words can be pasted in a field. */
export function usePastedFiles(
  _field: RefObject<TextInputInstance | null>,
  _onFiles: (files: PickedFile[]) => void,
): void {}
