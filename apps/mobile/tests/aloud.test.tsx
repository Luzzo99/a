import {
  API,
  DEFAULT_SETTINGS,
  NO_CITATIONS,
  type Message,
  type UserSettings,
} from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type * as SystemSpeech from 'expo-speech';
import type * as React from 'react';
import type * as SafeArea from 'react-native-safe-area-context';
import Chat from '../app/chat/[id]';
import { DialogHost } from '@/components/feedback';
import { i18n } from '@/i18n';
import { readCapabilities } from '@/services/capabilities';
import { queryClient } from '@/services/query';
import { stopSpeaking, useSpeech } from '@/services/speech';
import { send, stop, useChat, type LiveRun } from '@/stores/chat';
import { useFeedback } from '@/stores/feedback';
import { capabilities, signIn } from './support';

/** The conversation in writing, whose answers are read aloud too. */

const mockRouter = {
  push: jest.fn(),
  back: jest.fn(),
  setParams: jest.fn(),
  canGoBack: () => true,
};
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  get router() {
    return mockRouter;
  },
  useIsFocused: () => true,
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (effect: React.EffectCallback) =>
    jest.requireActual<typeof React>('react').useEffect(effect, [effect]),
}));
jest.mock('@shopify/flash-list', () => {
  const { createElement } = jest.requireActual<typeof React>('react');
  const { View } = jest.requireActual<{ View: React.ComponentType<React.PropsWithChildren> }>(
    'react-native',
  );
  return {
    FlashList: ({
      data,
      renderItem,
    }: {
      data: unknown[];
      renderItem: (info: { item: unknown }) => React.ReactNode;
    }) =>
      createElement(
        View,
        null,
        ...data.map((item, key) => createElement(View, { key }, renderItem({ item }))),
      ),
  };
});
jest.mock('@/hooks/use-dictation', () => ({
  useDictation: () => ({
    available: false,
    phase: 'idle',
    toggle: jest.fn(),
    stop: jest.fn(),
    finish: () => false,
  }),
}));
jest.mock('@/stores/chat', () => ({
  ...jest.requireActual<object>('@/stores/chat'),
  send: jest.fn(async () => undefined),
  stop: jest.fn(async () => undefined),
  watchConversation: () => () => undefined,
}));
let mockHasVoice = true;
let mockReason: 'refused' | null = null;
jest.mock('@/services/sound', () => ({
  ...jest.requireActual<object>('@/services/sound'),
  hasVoice: () => mockHasVoice,
  whySilent: () => mockReason,
  isRefusal: (error: unknown) => String(error).includes('NotAllowedError'),
}));
const mockAsked: { text: string; options: SystemSpeech.SpeechOptions }[] = [];
jest.mock('expo-speech', () => ({
  speak: (text: string, options: SystemSpeech.SpeechOptions) => mockAsked.push({ text, options }),
  stop: jest.fn(),
}));

const { SafeAreaProvider } = jest.requireActual<typeof SafeArea>('react-native-safe-area-context');
const show = () =>
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 47, bottom: 34, left: 0, right: 0 },
      }}
    >
      <QueryClientProvider client={queryClient}>
        <Chat />
        <DialogHost />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
const press = async (name: string | RegExp) =>
  fireEvent.press(await screen.findByRole('button', { name }));
const said = () => mockAsked.map(({ text }) => text);
const begins = (index: number) => act(() => mockAsked[index]?.options.onStart?.());

const id = (number: number) => `5d1a3f9e-6c0b-4b3e-9a55-${String(number).padStart(12, '0')}`;
const CHAT = id(1);
const NOW = '2026-06-01T10:00:00.000Z';
const conversation = {
  id: CHAT,
  title: 'Meteo',
  agentId: 'personal',
  projectId: null,
  archived: false,
  lastMessagePreview: null,
  lastMessageAt: null,
  createdAt: NOW,
};
const message = (number: number, role: Message['role'], content: string): Message => ({
  id: id(number),
  conversationId: CHAT,
  role,
  content,
  agentId: 'personal',
  runId: null,
  source: 'text',
  attachments: [],
  correction: null,
  activities: [],
  citations: NO_CITATIONS,
  createdAt: NOW,
});
const writes = (change: Partial<LiveRun> | null) =>
  act(() =>
    useChat.setState({
      live: change
        ? {
            [CHAT]: {
              phase: 'running',
              runId: id(900),
              text: '',
              activities: [],
              pending: null,
              error: null,
              ...change,
            },
          }
        : {},
    }),
  );

let settings: UserSettings;
beforeAll(async () => {
  await i18n.changeLanguage('it');
  await signIn('aloud', 600);
});
beforeEach(async () => {
  jest.clearAllMocks();
  mockParams = { id: CHAT };
  mockHasVoice = true;
  mockReason = null;
  mockAsked.length = 0;
  settings = DEFAULT_SETTINGS;
  queryClient.clear();
  useFeedback.setState({ toasts: [], dialog: null });
  useChat.setState({ live: {}, answered: null });
  server.reset();
  server
    .on(API.getCapabilities, capabilities)
    .on(API.getSettings, () => settings)
    .on(API.updateSettings, ({ body }) => (settings = { ...settings, ...(body as UserSettings) }))
    .on(API.getDashboard, () => undefined as never)
    .on(API.listAgents, { items: [] })
    .on(API.listApprovals, { items: [], nextCursor: null })
    .on(API.listGoals, { items: [], nextCursor: null })
    .on(API.listProjects, { items: [] })
    .on(API.createConversation, conversation)
    .on(API.getConversation, conversation)
    .on(API.listMessages, {
      items: [message(3, 'assistant', 'Dimmi.'), message(2, 'user', 'Ci sei?')],
      nextCursor: null,
    });
  await readCapabilities();
});
afterEach(() => act(() => void stopSpeaking()));
afterAll(() => queryClient.clear());

describe('a conversation in writing', () => {
  const field = () => screen.getByLabelText('Scrivi a JARVIS');

  it('is answered aloud by itself, until the user stops it', async () => {
    await show();
    await screen.findByText('Dimmi.');
    // What was there already is not news.
    expect(said()).toEqual([]);
    await writes({ text: 'A Torino piove. Port' });
    expect(said()).toEqual(['A Torino piove.']);
    await begins(0);
    // The answer is still being written: the button stops both.
    await press('Interrompi la risposta');
    expect(stop).toHaveBeenCalledWith(CHAT);
    expect(useSpeech.getState().messageId).toBeNull();

    await writes({ runId: id(901), text: 'Domani sole. E dopo', phase: 'running' });
    await act(() =>
      useChat.setState({
        live: {},
        answered: {
          message: message(5, 'assistant', 'Domani sole. E dopo pioggia.'),
          at: Date.now(),
        },
      }),
    );
    expect(said().slice(1)).toEqual(['Domani sole.', 'E dopo pioggia.']);
    await begins(1);
    // Now it is only being read.
    await press('Interrompi la risposta');
    expect(stop).toHaveBeenCalledTimes(1);
    expect(useSpeech.getState().messageId).toBeNull();
    expect(screen.queryByRole('button', { name: 'Interrompi la risposta' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Invia' })).toBeOnTheScreen();
  });

  it('gives the floor to who begins to write, and to who asks something else', async () => {
    await show();
    await screen.findByText('Dimmi.');
    await press('Ascolta');
    await begins(0);
    await fireEvent(field(), 'pressIn');
    expect(useSpeech.getState().messageId).toBeNull();

    await press('Ascolta');
    await begins(1);
    await fireEvent.changeText(field(), 'E domani?');
    // There is something to send: the button is for that.
    expect(screen.queryByRole('button', { name: 'Interrompi la risposta' })).toBeNull();
    await press('Invia');
    expect(useSpeech.getState().messageId).toBeNull();
    expect(send).toHaveBeenCalledWith(CHAT, { content: 'E domani?', attachments: [] });
  });

  it('can be left in writing, and the choice is remembered', async () => {
    await show();
    await screen.findByText('Dimmi.');
    await writes({ text: 'A Torino piove. Port' });
    await begins(0);
    await press('Rispondi solo per iscritto');
    expect(useSpeech.getState().messageId).toBeNull();
    // The page learns it a moment after the press, and the server on its own account.
    await screen.findByRole('button', { name: 'Rispondi a voce' });
    await waitFor(() => expect(settings.voice.speakReplies).toBe(false));
    await writes({ runId: id(902), text: 'Domani sole. E dopo' });
    expect(said()).toHaveLength(1);
    await press('Rispondi a voce');
    await waitFor(() => expect(said().at(-1)).toBe('Domani sole.'));
    expect(settings.voice.speakReplies).toBe(true);
  });

  it('offers the voice when the browser wants something to be pressed first', async () => {
    jest.useFakeTimers({ advanceTimers: true });
    try {
      await show();
      await screen.findByText('Dimmi.');
      mockReason = 'refused';
      await writes({ text: 'A Torino piove. Port' });
      await act(() => jest.advanceTimersByTimeAsync(1_000));
      // Nothing is being heard: there is only the answer to be stopped.
      mockReason = null;
      await press('Ascolta la risposta');
      expect(said()).toEqual(['A Torino piove.', 'A Torino piove.']);
      expect(screen.queryByRole('button', { name: 'Ascolta la risposta' })).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('has nothing to choose where there is no voice', async () => {
    mockHasVoice = false;
    await show();
    await screen.findByText('Dimmi.');
    expect(screen.queryByRole('button', { name: /^Rispondi/ })).toBeNull();
    await writes({ text: 'A Torino piove. Port' });
    expect(said()).toEqual([]);
  });
});

it('begins with a word for the user, and gets the voice ready', async () => {
  mockParams = { id: 'new' };
  await show();
  await screen.findByText('Come posso aiutarla, signore?');
  expect(screen.getByRole('button', { name: 'Rispondi solo per iscritto' })).toBeOnTheScreen();
  await press('Organizzami la giornata');
  await waitFor(() => expect(mockRouter.setParams).toHaveBeenCalled());
  expect(send).toHaveBeenCalledWith(CHAT, {
    content: 'Organizzami la giornata',
    attachments: [],
  });
});
