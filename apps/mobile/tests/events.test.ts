import { API, type UserEvent } from '@jarvis/types';
import { QueryObserver } from '@tanstack/react-query';
import { AppState } from 'react-native';
import { followUserEvents, onReconnect, refreshAfterWork, streamsHeld } from '@/services/events';
import { askSystem } from '@/services/on-screen';
import { onRefresh, queryClient } from '@/services/query';
import { api, endSession } from '@/services/session';
import { signIn } from './support';

/** The channels the app has opened: what each one would call at the first sign of life. */
type Say = (event: UserEvent) => void;
let channels: { open: () => void; say: Say; end: () => void; left: boolean }[];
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
  jest.spyOn(api, 'stream').mockImplementation((_endpoint, say, ...[, options]) => {
    return new Promise((resolve) => {
      const open = () => options?.onOpen?.();
      const channel = { open, say: say as Say, end: resolve, left: false };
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

it('reads everything again once it listens: what happened a moment before was told to nobody', async () => {
  const load = jest.fn(() => Promise.resolve(0));
  const watching = new QueryObserver(queryClient, { queryKey: ['something'], queryFn: load });
  const leave = watching.subscribe(() => undefined);
  await wait();
  expect(load).toHaveBeenCalledTimes(1);
  last().open();
  last().say({ type: 'connected' });
  await wait();
  expect(load).toHaveBeenCalledTimes(2);
  leave();
});

it('reads the automations again when one of them has something to say', () => {
  const read = jest.fn();
  onRefresh(API.listAutomations, read);
  const notice = (data: Record<string, string>) =>
    last().say({
      type: 'notification.created',
      notification: {
        id: '5d1a3f9e-6c0b-4b3e-9a55-0000000000cc',
        kind: 'reminder',
        title: 'Medicina',
        body: 'Prendi la pastiglia blu',
        data,
        readAt: null,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    });
  notice({ screen: 'approvals' });
  expect(read).not.toHaveBeenCalled();
  notice({ screen: 'automations', automationId: '5d1a3f9e-6c0b-4b3e-9a55-000000000001' });
  expect(read).toHaveBeenCalledTimes(1);
});

it('reads the agenda and the notes again after an answer, which may have changed them', () => {
  const endpoints = [
    API.getAgenda,
    API.getBriefing,
    API.getAppointment,
    API.listNotes,
    API.getNote,
  ];
  const read = jest.fn();
  for (const endpoint of endpoints) onRefresh(endpoint, () => read(endpoint.path));
  refreshAfterWork();
  expect(read.mock.calls.flat()).toEqual(expect.arrayContaining(endpoints.map(({ path }) => path)));
});

it('shows the title and the memories that arrive after an answer', () => {
  const read = [API.listConversations, API.getConversation, API.listMemories].map((endpoint) => {
    const again = jest.fn();
    onRefresh(endpoint, again);
    return again;
  });
  const conversationId = '5d1a3f9e-6c0b-4b3e-9a55-000000000002';
  last().say({ type: 'conversation.updated', conversationId });
  for (const again of read) expect(again).toHaveBeenCalledTimes(1);
});
