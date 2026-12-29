import {
  API,
  DEFAULT_SETTINGS,
  NO_CITATIONS,
  type GoalDetail,
  type Memory,
  type Message,
  type Suggestion,
} from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type * as React from 'react';
import type * as SafeArea from 'react-native-safe-area-context';
import Chat from '../app/chat/[id]';
import GoalPage from '../app/goals/[id]';
import MemoryPage from '../app/memory/[id]';
import Memories from '../app/memory/index';
import { DialogHost } from '@/components/feedback';
import { Suggestions } from '@/components/suggestions';
import { i18n } from '@/i18n';
import { readCapabilities } from '@/services/capabilities';
import { queryClient } from '@/services/query';
import { discard, retry, send, useChat, type LiveRun } from '@/stores/chat';
import { useFeedback } from '@/stores/feedback';
import { capabilities, signIn } from './support';

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  // The imports come before the line above.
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
  send: jest.fn(),
  retry: jest.fn(),
  discard: jest.fn(() => ({ content: '', attachments: [] })),
  watchConversation: () => () => undefined,
}));

const { SafeAreaProvider } = jest.requireActual<typeof SafeArea>('react-native-safe-area-context');
const show = (page: React.ReactElement) =>
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 47, bottom: 34, left: 0, right: 0 },
      }}
    >
      <QueryClientProvider client={queryClient}>
        {page}
        <DialogHost />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
const press = async (name: string | RegExp) =>
  fireEvent.press(await screen.findByRole('button', { name }));
const toasts = () => useFeedback.getState().toasts.map(({ text }) => text);

const id = (number: number) => `5d1a3f9e-6c0b-4b3e-9a55-${String(number).padStart(12, '0')}`;
const NOW = '2026-06-01T10:00:00.000Z';

beforeAll(async () => {
  await i18n.changeLanguage('it');
  await signIn('learning', 600);
});
beforeEach(async () => {
  jest.clearAllMocks();
  mockParams = {};
  queryClient.clear();
  useFeedback.setState({ toasts: [], dialog: null });
  useChat.setState({ live: {}, answered: null });
  server.reset();
  server
    .on(API.getCapabilities, capabilities)
    .on(API.getSettings, DEFAULT_SETTINGS)
    .on(API.listAgents, { items: [] })
    .on(API.listApprovals, { items: [], nextCursor: null })
    .on(API.listGoals, { items: [], nextCursor: null })
    .on(API.listProjects, { items: [] });
  await readCapabilities();
});
afterAll(() => queryClient.clear());

describe('an answer that is not right', () => {
  const CHAT = id(1);
  const message = (values: Partial<Message>): Message => ({
    id: id(3),
    conversationId: CHAT,
    role: 'assistant',
    content: 'La capitale è Sydney.',
    agentId: 'personal',
    runId: null,
    source: 'text',
    attachments: [],
    correction: null,
    activities: [],
    citations: NO_CITATIONS,
    createdAt: NOW,
    ...values,
  });
  const open = async (...said: Message[]) => {
    mockParams = { id: CHAT };
    server
      .on(API.getConversation, {
        id: CHAT,
        title: 'Capitali',
        agentId: 'personal',
        projectId: null,
        archived: false,
        lastMessagePreview: null,
        lastMessageAt: null,
        createdAt: NOW,
      })
      .on(API.listMessages, {
        items: [
          ...said,
          message({}),
          message({ id: id(2), role: 'user', content: 'Capitale dell’Australia?' }),
        ],
        nextCursor: null,
      });
    await show(<Chat />);
    await screen.findByText('Capitale dell’Australia?');
  };
  /** The button of the dialog, above the one of the answer. */
  const sending = () => screen.getAllByRole('button', { name: 'Correggi' }).at(-1)!;
  const going = (values: Partial<LiveRun>) =>
    useChat.setState({
      live: {
        [CHAT]: {
          phase: 'running',
          runId: null,
          text: '',
          activities: [],
          pending: null,
          error: null,
          ...values,
        },
      },
    });

  it('is corrected with a reason, and more words only if one wants', async () => {
    await open();
    // What the user has written is not to be corrected.
    expect(screen.getAllByRole('button', { name: 'Correggi' })).toHaveLength(1);
    await press('Correggi');
    screen.getByText('Che cosa non va in questa risposta?');
    screen.getByText('JARVIS risponde di nuovo e impara per le prossime volte.');
    await press('È troppo lunga');
    await screen.findByLabelText('Vuoi aggiungere altro? (facoltativo)');
    await fireEvent.press(sending());
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(CHAT, {
        content: '',
        attachments: [],
        correction: { messageId: id(3), reason: 'too_long' },
      }),
    );
  });

  it('for another reason needs some words', async () => {
    await open();
    await press('Correggi');
    await press('Altro');
    const words = await screen.findByLabelText('Che cosa deve cambiare?');
    expect(sending()).toBeDisabled();
    await fireEvent.changeText(words, 'Rispondi in inglese');
    await fireEvent.press(sending());
    await waitFor(() =>
      expect(jest.mocked(send).mock.calls[0]?.[1]).toMatchObject({
        content: 'Rispondi in inglese',
        correction: { reason: 'other' },
      }),
    );
  });

  it('stays as it is for who thinks better of it, or while another one is written', async () => {
    await open();
    await press('Correggi');
    await waitFor(() => expect(useFeedback.getState().dialog).not.toBeNull());
    useFeedback.getState().dialog?.onClose();
    going({});
    await waitFor(() => expect(screen.getByText('Sto pensando…')).toBeTruthy());
    await press('Correggi');
    expect(useFeedback.getState().dialog).toBeNull();
    expect(toasts()).toEqual(['Aspetta che JARVIS abbia finito di rispondere']);
    expect(send).not.toHaveBeenCalled();
  });

  it('does not promise to learn while the memory is off', async () => {
    server.on(API.getSettings, { ...DEFAULT_SETTINGS, memoryEnabled: false });
    await open();
    await waitFor(() =>
      expect(queryClient.getQueryData([API.getSettings.path])).toMatchObject({
        memoryEnabled: false,
      }),
    );
    await press('Correggi');
    await screen.findByText(/La memoria è spenta/);
  });

  it('shows in the conversation why it was corrected', async () => {
    await open(
      message({
        id: id(4),
        role: 'user',
        content: '',
        correction: { messageId: id(3), reason: 'wrong' },
      }),
    );
    screen.getByText('Correzione: risposta sbagliata');
  });

  it('can be corrected once more when the correction has not left', async () => {
    await open();
    going({
      phase: 'failed',
      pending: {
        id: id(9),
        content: 'È Canberra',
        attachments: [],
        correction: { messageId: id(3), reason: 'wrong' },
      },
      error: { code: 'offline', message: 'Niente rete' },
    });
    await screen.findByText('È Canberra');
    screen.getByText('Correzione: risposta sbagliata');
    // Its words alone would say little.
    expect(screen.queryByRole('button', { name: 'Modifica' })).toBeNull();
    await press('Riprova');
    expect(retry).toHaveBeenCalledWith(CHAT);
    await press('Annulla');
    expect(discard).toHaveBeenCalledWith(CHAT);
  });
});

describe('what JARVIS suggests', () => {
  const suggestion = (key: string, values: Partial<Suggestion> = {}): Suggestion => ({
    key,
    kind: 'problem',
    title: `Titolo di ${key}`,
    text: `Testo di ${key}`,
    action: { type: 'open', label: `Apri ${key}`, data: { screen: 'approvals' } },
    ...values,
  });
  let items: Suggestion[];
  const open = async (...all: Suggestion[]) => {
    items = all;
    server
      .on(API.listSuggestions, () => ({ items }))
      .on(API.dismissSuggestion, ({ body }) => {
        items = items.filter(({ key }) => key !== (body as { key: string }).key);
        return undefined;
      });
    await show(<Suggestions />);
    if (all.length > 0) await screen.findByText('Suggerimenti');
  };
  const dismissed = () => server.received(API.dismissSuggestion).map(({ body }) => body.key);

  it('takes no room when there is nothing to suggest', async () => {
    await open();
    await waitFor(() => expect(server.received(API.listSuggestions)).toHaveLength(1));
    expect(screen.queryByText('Suggerimenti')).toBeNull();
  });

  it('is little at a time, and what is put aside goes away', async () => {
    await open(suggestion('uno'), suggestion('due'), suggestion('tre'), suggestion('quattro'));
    screen.getByText('Titolo di uno');
    screen.getByText('Testo di due');
    expect(screen.queryByText('Titolo di tre')).toBeNull();
    await fireEvent.press(screen.getAllByRole('button', { name: 'Non ora' })[0]!);
    await waitFor(() => expect(screen.queryByText('Titolo di uno')).toBeNull());
    expect(dismissed()).toEqual(['uno']);
    await press('Un altro suggerimento');
    screen.getByText('Titolo di quattro');
    expect(screen.queryByRole('button', { name: /suggeriment/ })).toBeNull();
  });

  it('opens the page where it is settled, if the app has it', async () => {
    await open(
      suggestion('uno'),
      suggestion('due', {
        action: { type: 'open', label: 'Apri', data: { screen: 'una-pagina-futura' } },
      }),
    );
    expect(screen.queryByText('Titolo di due')).toBeNull();
    await press('Apri uno');
    expect(mockRouter.push).toHaveBeenCalledWith('/approvals');
    expect(dismissed()).toEqual([]);
  });

  it('is asked to the right agent, and not proposed again at once', async () => {
    server.on(API.createConversation, {
      id: id(7),
      title: null,
      agentId: 'planning',
      projectId: id(8),
      archived: false,
      lastMessagePreview: null,
      lastMessageAt: null,
      createdAt: NOW,
    });
    await open(
      suggestion('uno', {
        action: {
          type: 'ask',
          label: 'Riprendi',
          text: 'A che punto siamo?',
          agentId: 'planning',
          projectId: id(8),
        },
      }),
    );
    await press('Riprendi');
    await waitFor(() => expect(dismissed()).toEqual(['uno']));
    expect(server.received(API.createConversation)[0]?.body).toMatchObject({
      agentId: 'planning',
      projectId: id(8),
    });
    expect(send).toHaveBeenCalledWith(id(7), { content: 'A che punto siamo?', attachments: [] });
    await waitFor(() => expect(screen.queryByText('Titolo di uno')).toBeNull());
  });

  it('changes what JARVIS may do only after a yes', async () => {
    server.on(API.setToolRule);
    await open(
      suggestion('uno', {
        action: {
          type: 'rule',
          label: 'Non chiedere più',
          tool: 'computer_code',
          toolTitle: 'Programma sul computer',
          rule: 'always_allow',
        },
      }),
    );
    await press('Non chiedere più');
    await screen.findByText('Programma sul computer');
    screen.getByText(/^JARVIS lo farà senza chiederti conferma\./);
    await press('Annulla');
    expect(server.received(API.setToolRule)).toEqual([]);

    await press('Non chiedere più');
    await screen.findByText('Programma sul computer');
    fireEvent.press(screen.getAllByRole('button', { name: 'Non chiedere più' }).at(-1)!);
    await waitFor(() =>
      expect(server.received(API.setToolRule)).toMatchObject([
        { params: { name: 'computer_code' }, body: { rule: 'always_allow' } },
      ]),
    );
    await waitFor(() => expect(toasts()).toEqual(['Fatto: da ora JARVIS fa così']));
  });
});

describe('the lessons', () => {
  const lesson: Memory = {
    id: id(5),
    kind: 'lesson',
    content: 'Nelle ricette usa i grammi',
    importance: 0.7,
    pinned: false,
    corrections: 3,
    projectId: null,
    source: 'conversation',
    conversationId: null,
    createdAt: NOW,
    updatedAt: NOW,
  };

  it('are listed apart, with how often they had to be repeated', async () => {
    server.on(API.listMemories, ({ query }) => ({
      items: [lesson, { ...lesson, id: id(6), content: 'Dammi del tu', corrections: 1 }].slice(
        (query as { kind?: string }).kind === 'lesson' ? 0 : 1,
      ),
      nextCursor: null,
      total: 2,
    }));
    await show(<Memories />);
    await screen.findByText('Dammi del tu');
    expect(screen.queryByText(/corretto/)).toBeNull();
    await fireEvent.press(screen.getByText('Lezioni'));
    await screen.findByText('Nelle ricette usa i grammi');
    screen.getByText(/^Lezioni · corretto 3 volte · /);
  });

  it('say what they are for', async () => {
    mockParams = { id: lesson.id };
    server.on(API.getMemory, lesson);
    await show(<MemoryPage />);
    await screen.findByText(/^Nasce da una tua correzione/);
    screen.getByText(/ · corretto 3 volte$/);
    await fireEvent.press(screen.getByText('Preferenze'));
    expect(screen.queryByText(/^Nasce da una tua correzione/)).toBeNull();
  });
});

describe('a goal that has stopped', () => {
  const goal = (values: Partial<GoalDetail>): GoalDetail => ({
    id: id(6),
    objective: 'Organizza la festa',
    mode: 'assisted',
    status: 'partial',
    progress: 0.5,
    result: null,
    error: null,
    conversationId: null,
    automationId: null,
    createdAt: NOW,
    finishedAt: NOW,
    citations: NO_CITATIONS,
    steps: [],
    approvals: [],
    ...values,
  });
  const NAME = 'Riprendi da dove si è fermato';

  it('goes on from there with one press', async () => {
    mockParams = { id: id(6) };
    let now = goal({});
    server
      .on(API.getGoal, () => now)
      .on(API.resumeGoal, () => (now = goal({ status: 'running', finishedAt: null })));
    await show(<GoalPage />);
    await press(NAME);
    await screen.findByText('In corso');
    expect(server.received(API.resumeGoal)).toMatchObject([{ params: { id: id(6) } }]);
    expect(screen.queryByRole('button', { name: NAME })).toBeNull();
  });

  it.each(['completed', 'running', 'awaiting_plan_approval'] as const)(
    'is the only one that can: %s',
    async (status) => {
      mockParams = { id: id(6) };
      server.on(API.getGoal, goal({ status }));
      await show(<GoalPage />);
      await screen.findByText('Organizza la festa');
      expect(screen.queryByRole('button', { name: NAME })).toBeNull();
    },
  );
});
