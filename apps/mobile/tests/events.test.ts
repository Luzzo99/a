import { AppState } from 'react-native';
import { followUserEvents, onReconnect, streamsHeld } from '@/services/events';
import { askSystem } from '@/services/on-screen';
import { api, endSession } from '@/services/session';
import { signIn } from './support';

/** The channels the app has opened: what each one would call at the first sign of life. */
let channels: { open: () => void; end: () => void; left: boolean }[];
const last = () => channels.at(-1) as (typeof channels)[number];
const reconnected = jest.fn();
onReconnect(reconnected);
const change = jest.mocked(AppState.addEventListener);
const become = (state: 'active' | 'background') =>
  change.mock.calls.forEach(([, listener]) => listener(state));
const wait = (ms = 0) => jest.advanceTimersByTimeAsync(ms);
let stop: () => void;

beforeEach(async () => {
  jest.useFakeTimers();
  channels = [];
  reconnected.mockClear();
  change.mockClear();
  await signIn('first', 600);
  jest.spyOn(api, 'stream').mockImplementation((_endpoint, _onEvent, ...[, options]) => {
    return new Promise((resolve) => {
      const channel = { open: () => options?.onOpen?.(), end: resolve, left: false };
      options?.signal?.addEventListener('abort', () => {
        channel.left = true;
        resolve();
      });
      channels.push(channel);
    });
  });
  stop = followUserEvents();
});
afterEach(async () => {
  stop();
  await endSession();
  jest.useRealTimers();
});

it('a channel that says nothing is not waited for: the app asks by itself until one speaks', async () => {
  await wait(9_000);
  expect(streamsHeld()).toBe(false);
  await wait(1_500);
  expect(streamsHeld()).toBe(true);
  expect(last().left).toBe(true);
  await wait(1_000);
  expect(channels).toHaveLength(2);
  expect(reconnected).toHaveBeenCalledTimes(1);
  await wait(11_000);
  expect(channels).toHaveLength(3);
  expect(reconnected).toHaveBeenCalledTimes(2);

  last().open();
  expect(streamsHeld()).toBe(false);
  await wait(600_000);
  expect(channels).toHaveLength(3);
  expect(last().left).toBe(false);
});

it('closes when the app leaves the screen, and says so when it opens again', async () => {
  last().open();
  become('background');
  expect(last().left).toBe(true);
  await wait(60_000);
  expect(channels).toHaveLength(1);
  become('active');
  expect(channels).toHaveLength(2);
  expect(reconnected).toHaveBeenCalledTimes(1);
  // Android hides the app also when the system asks something for it.
  last().open();
  let answer = () => {};
  const asking = askSystem(() => new Promise<void>((resolve) => (answer = resolve)));
  become('background');
  expect(last().left).toBe(false);
  answer();
  await asking;
  // The server closes it with the token: a new one opens after a moment.
  last().end();
  await wait(1_100);
  expect(channels).toHaveLength(3);
});
