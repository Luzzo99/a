import type { FlashListRef } from '@shopify/flash-list';
import { act, renderHook } from '@testing-library/react-native';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { useEnd } from '@/hooks/use-end';

const ROOM = 600;
beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());
/** A list as the phone sees it: `y` is where it is, `content` how long it is, `room` how much is seen. */
async function open(content = 1000) {
  const scrollToEnd = jest.fn();
  const list = {
    current: {
      getScrollResponder: () => ({ scrollToEnd }),
      scrollToEnd,
    } as unknown as FlashListRef<unknown>,
  };
  const { result } = await renderHook(() => useEnd(list));
  const at = (y: number, height = content, room = ROOM) =>
    act(() =>
      result.current.watch.onScroll({
        nativeEvent: {
          contentOffset: { x: 0, y },
          contentSize: { width: 400, height },
          layoutMeasurement: { width: 400, height: room },
        },
      } as NativeSyntheticEvent<NativeScrollEvent>),
    );
  /** Whether the list goes to its end when something is added to it. */
  const follows = async (height = content + 100) => {
    scrollToEnd.mockClear();
    await act(() => result.current.watch.onContentSizeChange(400, height));
    return scrollToEnd.mock.calls.length > 0;
  };
  /** What a finger does on the list. */
  const drag = async (...places: number[]) => {
    result.current.watch.onScrollBeginDrag();
    for (const y of places) await at(y);
    result.current.watch.onScrollEndDrag();
  };
  await at(content - ROOM);
  return {
    at,
    drag,
    follows,
    scrollToEnd,
    watch: () => result.current.watch,
    away: () => result.current.away,
    toEnd: () => act(() => result.current.toEnd()),
  };
}

it('follows what is added, and stops for who goes back to read', async () => {
  const list = await open();
  expect(await list.follows()).toBe(true);
  await list.drag(390);
  expect(await list.follows()).toBe(false);
  expect(list.away()).toBe(false);
  await list.drag(100);
  expect(list.away()).toBe(true);
  // Down again, but not to the end.
  await list.drag(200);
  expect(await list.follows()).toBe(false);
  await list.drag(400);
  expect(list.away()).toBe(false);
  expect(await list.follows()).toBe(true);
});

it('notices who goes back slowly', async () => {
  const list = await open();
  await list.drag(399.6, 399.2, 398.8, 398.4);
  expect(await list.follows()).toBe(false);
});

it.each(['onTouchMove', 'onWheel', 'onKeyDown'] as const)(
  'notices who goes back in a browser: %s',
  async (gesture) => {
    const list = await open();
    list.watch()[gesture]();
    await list.at(300);
    expect(await list.follows()).toBe(false);
  },
);

it('notices who pulls the bar of the list, however long they hold it', async () => {
  const list = await open();
  list.watch().onPointerDown();
  jest.advanceTimersByTime(5_000);
  await list.follows();
  await list.at(300, 1100);
  expect(await list.follows()).toBe(false);
});

it('goes to its end again when it goes back by itself, as it does once its items are measured', async () => {
  const list = await open();
  list.scrollToEnd.mockClear();
  await list.at(282);
  expect(list.scrollToEnd).toHaveBeenCalledWith({ animated: false });
  expect(list.away()).toBe(false);
  await list.at(400);
  expect(await list.follows()).toBe(true);
});

it('notices a screen reader, which moves the list without a gesture', async () => {
  const list = await open();
  jest.advanceTimersByTime(600);
  await list.at(100);
  expect(list.away()).toBe(true);
  expect(await list.follows()).toBe(false);
});

it('stays where it was when another page covers it', async () => {
  const list = await open();
  await list.follows(0);
  await list.at(0, 0, 0);
  await list.at(0);
  expect(await list.follows()).toBe(true);

  await list.at(400);
  await list.drag(100);
  await list.follows(0);
  await list.at(100);
  expect(await list.follows()).toBe(false);
});

it('offers the way back when what is added takes the end far away', async () => {
  const list = await open();
  await list.drag(380);
  expect(list.away()).toBe(false);
  expect(await list.follows(1400)).toBe(false);
  expect(list.away()).toBe(true);
  await list.toEnd();
  expect(list.scrollToEnd).toHaveBeenCalledWith({ animated: true });
  expect(list.away()).toBe(false);
  expect(await list.follows(1500)).toBe(true);
});

it('does not take for the user what moves by itself', async () => {
  const list = await open();
  // The iPhone lets the list go beyond its end, and takes it back.
  for (const y of [440, 470, 430, 400]) await list.at(y);
  expect(await list.follows()).toBe(true);
  // The confirmation given goes away: the list is shorter.
  await list.at(250, 850);
  expect(await list.follows()).toBe(true);
  // The keyboard opens and closes.
  await list.at(400, 1000, 300);
  await list.at(700, 1000, 300);
  await list.at(400, 1000, 600);
  expect(await list.follows()).toBe(true);
});
