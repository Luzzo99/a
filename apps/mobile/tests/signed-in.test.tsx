import { AppError } from '@jarvis/shared';
import { API, DEFAULT_SETTINGS, type Notification, type UserEvent } from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, render } from '@testing-library/react-native';
import { SignedIn } from '@/components/signed-in';
import type * as Events from '@/services/events';
import { queryClient } from '@/services/query';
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
const notice = (data: Record<string, string>): Notification => ({
  id: '5d1a3f9e-6c0b-4b3e-9a55-0000000000cc',
  kind: 'approval',
  title: 'JARVIS chiede la tua conferma',
  body: 'Aggiungere «Chiamare Anna»',
  data,
  readAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
});
const toasts = () => useFeedback.getState().toasts;

beforeAll(() => signIn());
afterAll(() => queryClient.clear());

it('says what happens elsewhere, not what the open conversation already shows', async () => {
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
  const say = (data: Record<string, string>) =>
    act(() => arrive({ type: 'notification.created', notification: notice(data) }));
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
});
