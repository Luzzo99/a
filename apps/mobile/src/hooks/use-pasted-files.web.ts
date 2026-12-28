import { useEffect, useEffectEvent, type RefObject } from 'react';
import type { TextInputInstance } from 'react-native';
import type { PickedFile } from '@/services/picker';

/** A picture of the screen, or a file, pasted where one writes. */
export function usePastedFiles(
  field: RefObject<TextInputInstance | null>,
  onFiles: (files: PickedFile[]) => void,
): void {
  const paste = useEffectEvent((event: ClipboardEvent) => {
    const { files = [], types = [] } = event.clipboardData ?? {};
    // A table, or a page, comes with its picture too: its words are what is wanted.
    if (files.length === 0 || types.includes('text/plain')) return;
    event.preventDefault();
    onFiles(
      Array.from(files, (file) => ({
        kind: file.type.startsWith('image/') ? ('image' as const) : ('document' as const),
        uri: URL.createObjectURL(file),
        name: file.name,
        size: file.size,
      })),
    );
  });
  useEffect(() => {
    const element = field.current as unknown as HTMLElement | null;
    element?.addEventListener('paste', paste);
    return () => element?.removeEventListener('paste', paste);
  }, [field]);
}
