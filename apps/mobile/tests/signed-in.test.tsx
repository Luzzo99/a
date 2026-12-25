import { AppError } from '@jarvis/shared';
import { API, DEFAULT_SETTINGS, type Notification, type UserEvent } from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, render } from '@testing-library/react-native';
import { SignedIn } from '@/components/signed-in';
import type * as Events from '@/services/events';
import { queryClient } from '@/services/query';
import { saidAlready } from '@/services/said';
import { watchConversation } from '@/stores/chat';
import { useFeedback } from '@/stores/feedback';
import { capabilities, signIn } from './support';

const mockRouter = { push: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter }));
jest.mock('@/services/background', () => ({ startBackgroundRefresh: async () => undefined }));
jest.mock('@/services/device-bridge', () => ({ runDeviceCommands: async () => undefined }));
jest.mock('@/services/reminders', () => ({ syncReminders: async () => undefined }));
type Listener = (event: UserEvent) => void;
jest.mock('@/services/events', () => {
  const listeners = new Set<Listener>();
  return {
    ...jest.requireActual<typeof Events>('@/services/events'),
    followUserEvents: () => () => undefined,
    onUserEvent: (listener: Listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    arrive: (event: UserEvent) => listeners.forEach((listener) => listener(event)),
  };
});
const { arrive } = jest.requireMock<{ arrive: Listener }>('@/services/events');

const CONVERSATION = '5d1a3f9e-6c0b-4b3e-9a55-0000000000bb';
const MEDICINE = '5d1a3f9e-6c0b-4b3e-9a55-000000000001';
const PLANTS = '5d1a3f9e-6c0b-4b3e-9a55-000000000002';
const notice = (
  data: Record<string, string>,
  kind: Notification['kind'] = 'approval',
): Notification => ({
  id: '5d1a3f9e-6c0b-4b3e-9a55-0000000000cc',
  kind,
  title: kind === 'reminder' ? 'Medicina' : 'JARVIS chiede la tua conferma',
  body: kind === 'reminder' ? '' : 'Aggiungere «Chiamare Anna»',
  data,
  readAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
});
const toasts = () => useFeedback.getState().toasts;

beforeAll(() => signIn());
afterAll(() => queryClient.clear());

it('says what happens elsewhere, not what is already in front of the user', async () => {
  server
    .on(API.getCapabilities, capabilities)
    .on(API.getSettings, DEFAULT_SETTINGS)
    .on(API.getDashboard, () => {
      throw new AppError('forbidden', 'Non serve a questa prova');
    })
    .on(API.getActiveRun, { run: null });
  await render(
    <QueryClientProvider client={queryClient}>
      <SignedIn />
    </QueryClientProvider>,
  );
  const say = (...args: Parameters<typeof notice>) =>
    act(() => arrive({ type: 'notification.created', notification: notice(...args) }));
  const data = { screen: 'approvals', conversationId: CONVERSATION };

  const leave = watchConversation(CONVERSATION);
  await say(data);
  expect(toasts()).toEqual([]);

  leave();
  await say(data);
  expect(toasts().map(({ text }) => text)).toEqual([
    'JARVIS chiede la tua conferma\nAggiungere «Chiamare Anna»',
  ]);
  toasts()[0]?.onPress?.();
  expect(mockRouter.push).toHaveBeenCalledWith('/approvals');

  // This phone has rung for it by itself, on time: the server comes up to a quarter of a minute later.
  saidAlready(MEDICINE, 'phone');
  await say({ screen: 'automations', automationId: MEDICINE }, 'reminder');
  expect(toasts()).toHaveLength(1);
  await say({ screen: 'automations', automationId: PLANTS }, 'reminder');
  expect(toasts().map(({ text }) => text)).toContain('Medicina');
});
