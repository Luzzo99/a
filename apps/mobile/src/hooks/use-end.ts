import type { FlashListRef } from '@shopify/flash-list';
import { useRef, useState, type RefObject } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

/** From here on the end counts as reached. */
const NEAR = 48;
/** From here on the way back to the end is worth a button. */
const FAR = 160;

/**
 * Keeps the end of a list in view while it grows, until the user goes back to read something. A list does
 * so only for new items, and not always for one that grows.
 */
export function useEnd<T>(list: RefObject<FlashListRef<T> | null>) {
  const [away, setAway] = useState(false);
  const following = useRef(true);
  const last = useRef({ offset: 0, content: 0, room: 0 });

  const follow = (content = last.current.content) => {
    if (following.current) list.current?.getScrollResponder()?.scrollToEnd({ animated: false });
    else setAway(content - last.current.room - last.current.offset > FAR);
  };
  return {
    /** Whether the user is reading far from the end. */
    away,
    toEnd: () => {
      following.current = true;
      setAway(false);
      void list.current?.scrollToEnd({ animated: true });
    },
    /** For the list. */
    watch: {
      scrollEventThrottle: 16,
      onLayout: () => follow(),
      onContentSizeChange: (_width: number, height: number) => {
        // Browsers hide the list under another page, and may bring it back at its beginning.
        if (height === 0) last.current = { ...last.current, content: 0, room: 0 };
        follow(height);
      },
      onScroll: ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
        const before = last.current;
        const content = nativeEvent.contentSize.height;
        const room = nativeEvent.layoutMeasurement.height;
        // Browsers tell the end of a movement a moment later, when another page may cover the list.
        if (room === 0) return;
        const end = Math.max(0, content - room);
        // The iPhone lets a list be pulled beyond its ends, and then takes it back.
        const offset = Math.min(Math.max(0, nativeEvent.contentOffset.y), end);
        // A list that gets shorter, or has more room, goes back without being asked by anybody.
        const moved = content > before.content - 1 && room < before.room + 1;
        if (moved && offset < before.offset - 1) following.current = false;
        else if (offset > before.offset && end - offset < NEAR) following.current = true;
        // Many small steps back make a long one.
        const slow = following.current && moved;
        last.current = { offset: slow ? Math.max(offset, before.offset) : offset, content, room };
        setAway(!following.current && end - offset > FAR);
      },
    },
  };
}
