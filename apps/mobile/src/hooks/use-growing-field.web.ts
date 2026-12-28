import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { TextInputInstance } from 'react-native';

/**
 * The place for a field that is as tall as its text, between the least and the most of its style, also when
 * it is not the user who writes. Without a text the field is left as it is.
 */
export function useGrowingField(text: string | undefined): RefObject<TextInputInstance | null> {
  const field = useRef<TextInputInstance>(null);
  useLayoutEffect(() => {
    const area = field.current as unknown as HTMLTextAreaElement | null;
    const box = area?.parentElement;
    if (!area || !box || text === undefined) return;
    let width = 0;
    const fit = () => {
      if (area.offsetWidth === width) return;
      width = area.offsetWidth;
      // Only a field without a height tells how tall its text is. What is around must not move meanwhile.
      const before = box.style.minHeight;
      box.style.minHeight = `${box.offsetHeight}px`;
      area.style.height = '0';
      area.style.height = `${area.scrollHeight}px`;
      box.style.minHeight = before;
      // Who dictates follows the last words.
      if (document.activeElement !== area) area.scrollTop = area.scrollHeight;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(area);
    return () => observer.disconnect();
  }, [text]);
  return field;
}
