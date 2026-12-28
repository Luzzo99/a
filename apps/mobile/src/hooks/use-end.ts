import type { FlashListRef } from '@shopify/flash-list';
import { useRef, useState, type RefObject } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

/** From here on the end counts as reached. */
const NEAR = 48;
/** From here on the way back to the end is worth a button. */
const FAR = 160;
/** For so long after a change the list may still move by itself. */
const SETTLING_MS = 500;

/**
 * Keeps the end of a list in view while it grows, until the user goes back to read something. A list does
 * so only for new items, and not always for one that grows.
 */
export function useEnd<T>(list: RefObject<FlashListRef<T> | null>) {
  const [away, setAway] = useState(false);
  const following = useRef(true);
  const last = useRef({ offset: 0, content: 0, room: 0 });
  const changedAt = useRef(0);
  const held = useRef(false);
  const touchedAt = useRef(0);

  const touch = () => {
    touchedAt.current = Date.now();
  };
  const hold = () => {
    held.current = true;
  };
  const release = () => {
    held.current = false;
    touch();
  };
  /**
   * Whether it is the user who moves the list. Once measured, its items are put in their place again,
   * and the list goes back with them. A screen reader moves it without a gesture, but not at that moment.
   */
  const byHand = () => {
    const now = Date.now();
    return (
      held.current || now - touchedAt.current < SETTLING_MS || now - changedAt.current > SETTLING_MS
    );
  };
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
      onScrollBeginDrag: hold,
      onScrollEndDrag: release,
      // What a browser has in their place: a finger, a mouse on the bar of the list, a wheel, a key.
      onTouchMove: touch,
      onPointerDown: hold,
      onPointerUp: release,
      onPointerCancel: release,
      onWheel: touch,
      onKeyDown: touch,
      onLayout: () => {
        changedAt.current = Date.now();
        follow();
      },
      onContentSizeChange: (_width: number, height: number) => {
        changedAt.current = Date.now();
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
        if (content !== before.content || room !== before.room) changedAt.current = Date.now();
        const end = Math.max(0, content - room);
        // The iPhone lets a list be pulled beyond its ends, and then takes it back.
        const offset = Math.min(Math.max(0, nativeEvent.contentOffset.y), end);
        // A list that gets shorter, or has more room, goes back without being asked by anybody.
        const moved = content > before.content - 1 && room < before.room + 1;
        const back = moved && offset < before.offset - 1;
        const strayed = back && following.current && !byHand();
        if (back && !strayed) following.current = false;
        else if (offset > before.offset && end - offset < NEAR) following.current = true;
        // Many small steps back make a long one.
        const slow = following.current && moved && !strayed;
        last.current = { offset: slow ? Math.max(offset, before.offset) : offset, content, room };
        if (strayed) follow();
        else setAway(!following.current && end - offset > FAR);
      },
    },
  };
}
