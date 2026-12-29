import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppError } from '@jarvis/shared';
import {
  API,
  DEFAULT_SETTINGS,
  NO_CITATIONS,
  type Approval,
  type Conversation,
  type Message,
  type Notification,
  type RunEvent,
  type UserSettings,
} from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as SystemSpeech from 'expo-speech';
import type * as React from 'react';
import { AppState, Platform } from 'react-native';
import type * as SafeArea from 'react-native-safe-area-context';
import { DialogHost } from '@/components/feedback';
import { Talk } from '@/components/talk';
import { i18n } from '@/i18n';
import { keyOf, queryClient } from '@/services/query';
import { api, endSession } from '@/services/session';
import { stopSpeaking } from '@/services/speech';
import { captionAt } from '@/services/voice/caption';
import type { EarsListener } from '@/services/voice/ears';
import { useListening } from '@/services/voice/listening';
import { tell } from '@/services/voice/notices';
import { startOver, useTalk } from '@/services/voice/talk';
import { useChat } from '@/stores/chat';
import { useFeedback } from '@/stores/feedback';
import { capabilities, signIn } from './support';

const mockRouter = {
  push: jest.fn(),
  back: jest.fn(),
  replace: jest.fn(),
  setParams: jest.fn(),
  canGoBack: () => true,
};
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  get router() {
    return mockRouter;
  },
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (effect: React.EffectCallback) =>
    jest.requireActual<typeof React>('react').useEffect(effect, [effect]),
}));
jest.mock('@/components/nucleus', () => ({ Nucleus: () => null }));
let mockHasMouse = false;
jest.mock('@/services/voice/platform', () => ({
  get hasMouse() {
    return mockHasMouse;
  },
}));
/** Ears that hear what the test says. */
let mockCanHear = false;
const mockEars: {
  listener: EarsListener;
  isOpen: boolean;
  forget: jest.Mock;
  finish: jest.Mock;
}[] = [];
jest.mock('@/services/voice/ears', () => ({
  canHear: () => mockCanHear,
  useCanHear: () => mockCanHear,
  openEars: (language: string, listener: EarsListener) => {
    const ears = {
      language,
      listener,
      isOpen: true,
      forget: jest.fn(),
      finish: jest.fn(() => false),
      close: () => {
        ears.isOpen = false;
      },
    };
    mockEars.push(ears);
    return ears;
  },
}));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => undefined }));
/** Some browsers have no voice at all, and others want a touch before they let it be heard. */
let mockHasVoice = true;
let mockCanStart = true;
jest.mock('@/services/sound', () => ({
  ...jest.requireActual<object>('@/services/sound'),
  hasVoice: () => mockHasVoice,
  canStartAlone: () => mockCanStart,
}));
/** What the voice of the phone was asked to say. */
const mockAsked: { text: string; options: SystemSpeech.SpeechOptions }[] = [];
jest.mock('expo-speech', () => ({
  speak: (text: string, options: SystemSpeech.SpeechOptions) => mockAsked.push({ text, options }),
  stop: jest.fn(),
}));

const CONVERSATION = '5d1a3f9e-6c0b-4b3e-9a55-0000000000bb';
const NOW = '2026-06-01T10:00:00.000Z';
const id = (number: number) => `5d1a3f9e-6c0b-4b3e-9a55-${String(number).padStart(12, '0')}`;
const conversation: Conversation = {
  id: CONVERSATION,
  title: 'Meteo',
  agentId: 'personal',
  projectId: null,
  archived: false,
  lastMessagePreview: null,
  lastMessageAt: null,
  createdAt: NOW,
};
const message = (role: 'user' | 'assistant', content: string, number: number): Message => ({
  id: id(number),
  conversationId: CONVERSATION,
  role,
  content,
  agentId: 'personal',
  runId: null,
  source: role === 'user' ? 'voice' : 'text',
  attachments: [],
  activities: [],
  correction: null,
  citations: NO_CITATIONS,
  createdAt: NOW,
});

/** The answers being written, as the server sees them. */
interface Line {
  runId: string;
  body: { content: string; spoken?: boolean; heard?: number | null };
  say: (event: RunEvent) => void;
  end: () => void;
}
let lines: Line[];
const last = () => lines.at(-1) as Line;
const wait = (ms = 0) => act(() => jest.advanceTimersByTimeAsync(ms));

/** The server begins to answer, and has written this. */
const write = async (text: string) => {
  const { runId, say } = last();
  await act(() => {
    say({ type: 'run.started', runId, agentId: 'personal', userMessage: null });
    say({ type: 'run.snapshot', runId, status: 'running', text, activities: [] });
  });
  await wait();
};
const complete = async (content: string) => {
  const { runId, say, end } = last();
  await act(() => {
    say({ type: 'run.completed', runId, message: message('assistant', content, lines.length) });
    end();
  });
  await wait();
};
/** The voice of the phone says something, and tells where it is. */
const speaks = (index: number, character?: number) =>
  act(() => {
    const { options } = mockAsked[index] as (typeof mockAsked)[number];
    const onBoundary = options.onBoundary as (event: { charIndex: number }) => void;
    options.onStart?.();
    if (character) onBoundary({ charIndex: character });
  });
const hasSpoken = (index: number) => act(() => mockAsked[index]?.options.onDone?.());

const { SafeAreaProvider } = jest.requireActual<typeof SafeArea>('react-native-safe-area-context');
/** What he said by himself when the page was opened. */
let greeting = '';
let settings: UserSettings;
const show = async ({ finishes = true } = {}) => {
  mockAsked.length = 0;
  // They have been read already, by the page this one is opened from.
  queryClient.setQueryData(keyOf(API.getSettings), settings);
  const page = await render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 47, bottom: 34, left: 0, right: 0 },
      }}
    >
      <QueryClientProvider client={queryClient}>
        <Talk />
        <DialogHost />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
  await wait();
  // He says hello to who comes to talk about nothing yet.
  greeting = mockAsked.map(({ text }) => text).join(' ');
  if (finishes) await act(() => mockAsked.splice(0).forEach(({ options }) => options.onDone?.()));
  return page;
};
const field = () => screen.getByLabelText('Parla o scrivi a JARVIS');
const dictate = (words: string) => fireEvent.changeText(field(), words);
const press = async (name: string) => {
  await fireEvent.press(screen.getByRole('button', { name }));
  await wait();
};
/** The nucleus, which often does the same thing as the button of the field: that comes after it. */
const touch = async (name: string) => {
  const [nucleus] = screen.getAllByRole('button', { name });
  await fireEvent.press(nucleus as NonNullable<typeof nucleus>);
  await wait();
};
const sent = () => lines.map(({ body }) => body.content);

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(NOW) });
  await i18n.changeLanguage('it');
  lines = [];
  mockAsked.length = 0;
  mockParams = {};
  settings = DEFAULT_SETTINGS;
  mockHasVoice = true;
  mockCanStart = true;
  mockHasMouse = false;
  mockCanHear = false;
  mockEars.length = 0;
  await AsyncStorage.clear();
  jest.clearAllMocks();
  useFeedback.setState({ toasts: [], dialog: null });
  await signIn('talk', 600);
  server.reset();
  server
    .on(API.getCapabilities, { ...capabilities, ai: 'claude' })
    .on(API.getSettings, () => settings)
    .on(API.createConversation, conversation)
    .on(API.getActiveRun, { run: null })
    .on(API.listMessages, { items: [], nextCursor: null })
    .on(API.listApprovals, { items: [], nextCursor: null })
    .on(API.listGoals, { items: [], nextCursor: null })
    .on(API.cancelRun, () => {
      const { runId, say, end } = last();
      say({ type: 'run.cancelled', runId });
      end();
      return undefined;
    });
  jest.spyOn(api, 'stream').mockImplementation((_endpoint, onEvent, ...[input]) => {
    const { body } = input as unknown as Line;
    return new Promise((resolve) => {
      lines.push({
        runId: id(900 + lines.length),
        body,
        say: onEvent as Line['say'],
        end: resolve,
      });
    });
  });
});
afterEach(async () => {
  stopSpeaking();
  await endSession();
  queryClient.clear();
  jest.useRealTimers();
});

describe('talking with JARVIS', () => {
  it('sends what was said, reads the answer while it is written and then shows it in full', async () => {
    await show();
    expect(screen.getByText('Mi dica')).toBeOnTheScreen();
    expect(screen.getByText(/microfono della tastiera/)).toBeOnTheScreen();
    expect(screen.getByText(/^Le rispondo a voce/)).toBeOnTheScreen();
    await dictate('Che tempo fa a Torino');
    expect(screen.getByText('La ascolto')).toBeOnTheScreen();
    expect(lines).toEqual([]);
    await press('Invia');
    expect(server.received(API.createConversation)).toHaveLength(1);
    expect(last().body).toMatchObject({
      content: 'Che tempo fa a Torino',
      spoken: true,
      heard: null,
    });
    expect(screen.getByText('Un momento…')).toBeOnTheScreen();
    expect(screen.getByText('Che tempo fa a Torino')).toBeOnTheScreen();

    await write('A Torino piove. Porta');
    expect(mockAsked.map(({ text }) => text)).toEqual(['A Torino piove.']);
    await speaks(0, 9);
    expect(screen.getByText('Un tocco e mi fermo')).toBeOnTheScreen();
    expect(
      screen.getByText(/^A Torino piove\./, { includeHiddenElements: true }),
    ).toBeOnTheScreen();
    await complete('A Torino piove. Porta **l’ombrello**.');
    await speaks(1);
    // It is said before it is shown.
    expect(screen.queryByLabelText('JARVIS')).toBeNull();
    await hasSpoken(0);
    await hasSpoken(1);
    expect(screen.getByLabelText('JARVIS')).toHaveTextContent(/Porta l’ombrello\./);
    expect(screen.getByText('Mi dica')).toBeOnTheScreen();

    // The conversation goes on.
    await dictate('E domani');
    await press('Invia');
    expect(server.received(API.createConversation)).toHaveLength(1);
    expect(last().body).toMatchObject({ content: 'E domani', heard: null });
  });

  it('stops speaking when somebody talks over him, and knows what was heard', async () => {
    const answer = 'A Torino piove tutto il giorno. Porta l’ombrello con te.';
    await show();
    await dictate('Che tempo fa');
    await press('Invia');
    await write(answer);
    await complete(answer);
    await speaks(0, 9);
    // The microphone hears JARVIS too, who is next to it.
    await dictate('A Torino piove tutto');
    expect(screen.getByText('Un tocco e mi fermo')).toBeOnTheScreen();
    await dictate('A Torino piove tutto aspetta e a Roma');
    expect(screen.getByText('La ascolto')).toBeOnTheScreen();
    await press('Invia');
    expect(last().body).toMatchObject({
      content: 'aspetta e a Roma',
      heard: answer.indexOf('piove'),
    });
  });

  it('leaves what he was writing when something else is asked', async () => {
    await show();
    await dictate('Raccontami una storia');
    await press('Invia');
    await write('C’era una volta un re. E');
    await speaks(0, 3);
    await dictate('No, una barzelletta');
    await press('Invia');
    expect(server.received(API.cancelRun)).toMatchObject([{ params: { id: id(900) } }]);
    expect(sent()).toEqual(['Raccontami una storia', 'No, una barzelletta']);
    expect(last().body.heard).toBe(3);

    await write('Un carciofo');
    await touch('Interrompi JARVIS');
    expect(server.received(API.cancelRun)).toHaveLength(2);
    expect(screen.getByText('Mi dica')).toBeOnTheScreen();
  });

  it('sends by itself a sentence that ends with his name, but only when it was said', async () => {
    await show();
    await dictate('Ehi Jarvis');
    await wait(3_000);
    expect(lines).toEqual([]);
    await dictate('Ehi Jarvis che ore sono Jarvis');
    await wait(1_000);
    // He was not finished.
    await dictate('Ehi Jarvis che ore sono Jarvis a Tokyo');
    await wait(3_000);
    expect(lines).toEqual([]);
    await dictate('Ehi Jarvis che ore sono a Tokyo, Jarvis.');
    await wait(1_300);
    expect(sent()).toEqual(['Ehi Jarvis che ore sono a Tokyo']);
    await complete('Le sette.');

    const typed = 'Mi piace Jarvis';
    for (let length = 1; length <= typed.length; length += 1) await dictate(typed.slice(0, length));
    await wait(3_000);
    expect(lines).toHaveLength(1);
    // Who dictates can also say to go to a new line.
    await dictate('');
    await dictate('Ho finito\n');
    await wait();
    expect(sent().at(-1)).toBe('Ho finito');
  });

  it('uses another field for the next sentence, and gives back what did not leave', async () => {
    server.on(API.createConversation, () => {
      throw new AppError('quota_exceeded', 'Hai finito le risposte di oggi');
    });
    await show();
    const before = field();
    await dictate('Che tempo fa');
    await press('Invia');
    expect(useFeedback.getState().toasts[0]?.text).toBe('Hai finito le risposte di oggi');
    expect(field()).not.toBe(before);
    expect(field().props.value).toBe('Che tempo fa');
    expect(screen.queryByText(/microfono della tastiera/)).toBeOnTheScreen();
    await wait(1_000);
    expect(before.props.value).toBe('');
    expect(field().props.value).toBe('Che tempo fa');
  });

  it('keeps what is being written, also right after two short sentences', async () => {
    await show();
    for (const words of ['Ciao', 'Come va']) {
      await dictate(words);
      await press('Invia');
      expect(field().props.value).toBe('');
      await write('');
      await wait(300);
    }
    await dictate('Raccontami una storia');
    await wait(1_000);
    expect(field().props.value).toBe('Raccontami una storia');
    expect(sent()).toEqual(['Ciao', 'Come va']);
  });

  it('can answer only in writing', async () => {
    await show();
    await press('Rispondi solo per iscritto');
    expect(screen.queryByText(/^Le rispondo a voce/)).toBeNull();
    await dictate('Che tempo fa');
    await press('Invia');
    await write('A Torino piove. Porta');
    expect(mockAsked).toEqual([]);
    expect(screen.getByText('A Torino piove. Porta')).toBeOnTheScreen();
    await press('Rispondi a voce');
    expect(mockAsked.map(({ text }) => text)).toEqual(['A Torino piove.']);
  });

  it('answers in writing where there is no voice, without offering one', async () => {
    mockHasVoice = false;
    await show();
    expect(greeting).toBe('');
    expect(screen.getByText(/microfono della tastiera/)).toBeOnTheScreen();
    expect(screen.queryByText(/^Le rispondo a voce/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Rispondi solo per iscritto' })).toBeNull();
    await dictate('Che tempo fa');
    await press('Invia');
    await write('A Torino piove. Porta');
    expect(screen.getByText('A Torino piove. Porta')).toBeOnTheScreen();
    await complete('A Torino piove. Porta l’ombrello.');
    expect(screen.getByRole('button', { name: 'Copia' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Ascolta' })).toBeNull();
    expect(mockAsked).toEqual([]);
  });

  it('goes on with the last conversation for a while, and begins another one on request', async () => {
    const page = await show();
    await dictate('Che tempo fa');
    await press('Invia');
    await complete('Piove.');
    await page.unmount();
    await wait(60_000);
    const again = await show();
    // They have already said hello to each other.
    expect(greeting).toBe('');
    expect(useTalk.getState().conversationId).toBe(CONVERSATION);
    await press('Altre azioni');
    await press('Apri la trascrizione');
    expect(mockRouter.replace).toHaveBeenCalledWith({
      pathname: '/chat/[id]',
      params: { id: CONVERSATION },
    });
    await press('Altre azioni');
    await press('Nuova conversazione');
    expect(screen.getByText(/microfono della tastiera/)).toBeOnTheScreen();
    await dictate('Buongiorno');
    await press('Invia');
    expect(server.received(API.createConversation)).toHaveLength(2);
    await again.unmount();
    await wait(11 * 60_000);
    await show();
    expect(greeting).toBe('Buongiorno, signore. Mi dica.');
    expect(useTalk.getState().conversationId).toBeNull();
  });

  it('says hello as the person likes, when he can and is allowed to', async () => {
    let page = await show();
    expect(greeting).toBe('Buongiorno, signore. Mi dica.');
    expect(screen.getByRole('heading', { name: 'Buongiorno, signore' })).toBeOnTheScreen();
    const comeBack = async (hours: number) => {
      await page.unmount();
      await wait(hours * 60 * 60_000);
      page = await show();
    };
    settings = {
      ...DEFAULT_SETTINGS,
      personality: { style: 'friendly', formal: false, address: '' },
    };
    await comeBack(6);
    expect(greeting).toBe('Buonasera, Anna. Dimmi pure.');
    // Safari wants something to be pressed first: the greeting is there to be read.
    mockCanStart = false;
    await comeBack(1);
    expect(greeting).toBe('');
    expect(screen.getByText('Buonasera, Anna')).toBeOnTheScreen();
    mockCanStart = true;
    await press('Rispondi solo per iscritto');
    await comeBack(1);
    expect(greeting).toBe('');
  });

  it('goes on with the conversation it was opened from', async () => {
    mockParams = { conversationId: CONVERSATION };
    server.on(API.listMessages, {
      items: [message('assistant', 'Piove.', 2), message('user', 'Che tempo fa?', 1)],
      nextCursor: null,
    });
    await show();
    expect(greeting).toBe('');
    expect(await screen.findByText('Piove.')).toBeOnTheScreen();
    expect(screen.getByText('Che tempo fa?')).toBeOnTheScreen();
    await dictate('E domani');
    await press('Invia');
    expect(server.received(API.createConversation)).toEqual([]);
    await act(startOver);
  });

  it('shows what waits for a confirmation, and what went wrong', async () => {
    const approval: Approval = {
      id: id(50),
      runId: id(900),
      goalId: null,
      conversationId: CONVERSATION,
      agentId: 'personal',
      tool: 'email_send',
      toolTitle: 'Invia un’email',
      summary: 'Email ad Anna',
      args: {},
      risk: 'sensitive',
      reason: 'sensitive_action',
      grantScopes: [],
      status: 'pending',
      createdAt: NOW,
      expiresAt: '2026-06-02T10:00:00.000Z',
      decidedAt: null,
    };
    await show();
    await dictate('Scrivi ad Anna');
    await press('Invia');
    server.on(API.listApprovals, { items: [approval], nextCursor: null });
    await write('Scrivo ad Anna');
    await act(() =>
      last().say({ type: 'run.approval_required', runId: last().runId, approvals: [approval] }),
    );
    await wait(100);
    expect(mockAsked.map(({ text }) => text)).toEqual([
      'Scrivo ad Anna',
      'Mi serve una sua conferma, signore.',
    ]);
    await hasSpoken(0);
    await hasSpoken(1);
    expect(await screen.findByText('Email ad Anna')).toBeOnTheScreen();
    expect(screen.getByText('In attesa della sua decisione')).toBeOnTheScreen();

    server.on(API.listApprovals, { items: [], nextCursor: null });
    // Saying something else is a way of answering too.
    await dictate('Lascia stare');
    await press('Invia');
    expect(server.received(API.cancelRun)).toEqual([]);
    const { runId, say, end } = last();
    await act(() => {
      say({ type: 'run.failed', runId, error: { code: 'ai_refused', message: 'Non posso' } });
      end();
    });
    await wait();
    expect(screen.getByText('Non posso')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Riprova' })).toBeOnTheScreen();
    expect(useChat.getState().live[CONVERSATION]?.phase).toBe('failed');
  });
});

describe('talking without touching anything', () => {
  const ears = () => mockEars.at(-1) as (typeof mockEars)[number];
  const isHeard = () => ears()?.isOpen ?? false;
  const opens = () => act(() => ears().listener.onOpen());
  const hear = (words: string, settled = false, quietMs?: number) =>
    act(() => ears().listener.onWords(words, settled, quietMs));
  /** Only the ears of JARVIS tell that something has begun, and that its words are coming. */
  const voice = (isSpeaking: boolean) => act(() => ears().listener.onVoice?.(isSpeaking));
  const start = async () => {
    await press('Parla con JARVIS');
    await opens();
  };
  /** JARVIS says all he has to say. */
  const finish = async (content: string) => {
    const from = mockAsked.length;
    await complete(content);
    for (let index = from; index < mockAsked.length; index += 1) {
      await speaks(index);
      await hasSpoken(index);
    }
    await wait();
  };
  beforeEach(() => {
    mockCanHear = true;
  });

  it('needs one touch, then JARVIS answers and listens again', async () => {
    await show();
    expect(screen.getByText('Tocchi e parli')).toBeOnTheScreen();
    expect(screen.getByText(/^Tocchi il nucleo e parli/)).toBeOnTheScreen();
    expect(screen.getByText('Per interrompermi basta un tocco.')).toBeOnTheScreen();
    expect(screen.queryByText(/microfono della tastiera/)).toBeNull();
    expect(mockEars).toEqual([]);

    await start();
    expect(ears()).toMatchObject({ language: 'it-IT' });
    expect(screen.getByText('La ascolto')).toBeOnTheScreen();
    expect(screen.getByText(/^Parli pure/)).toBeOnTheScreen();
    await hear('che tempo');
    await wait(1_000);
    await hear('che tempo fa domani');
    expect(screen.getByText('che tempo fa domani')).toBeOnTheScreen();
    await wait(1_300);
    expect(lines).toEqual([]);
    await wait(100);
    expect(last().body).toMatchObject({ content: 'che tempo fa domani', spoken: true });
    expect(ears().forget).toHaveBeenCalledTimes(1);
    // Until he begins to answer, the user can still add something.
    expect(screen.getByText('Un momento…')).toBeOnTheScreen();
    expect(isHeard()).toBe(true);

    await write('Domani piove. Porta');
    expect(isHeard()).toBe(false);
    await finish('Domani piove. Porta l’ombrello.');
    await speaks(0);
    await hasSpoken(0);
    await hasSpoken(1);
    expect(isHeard()).toBe(false);
    await wait(300);
    expect(mockEars).toHaveLength(2);
    await opens();
    expect(screen.getByText('La ascolto')).toBeOnTheScreen();
    await hear('grazie', true);
    await wait(700);
    expect(sent()).toEqual(['che tempo fa domani', 'grazie']);

    // Everything stops with the page.
    await screen.unmount();
    expect(isHeard()).toBe(false);
    expect(useListening.getState()).toMatchObject({ on: false, words: '' });
  });

  it('waits for who has not finished, and does not for who says so', async () => {
    await show();
    await start();
    await hear('ricordami domani alle', true);
    await wait(2_500);
    expect(lines).toEqual([]);
    await hear('ricordami domani alle nove di chiamare il medico');
    await wait(1_400);
    expect(sent()).toEqual(['ricordami domani alle nove di chiamare il medico']);
    await finish('Fatto.');
    await wait(300);
    await opens();

    await hear('e dopodomani, Jarvis');
    await wait(500);
    expect(sent().at(-1)).toBe('e dopodomani');
    await finish('Anche.');
    await wait(300);
    await opens();

    await hear('raccontami una storia');
    await press('Ho finito di parlare');
    expect(sent().at(-1)).toBe('raccontami una storia');
    await finish('C’era una volta.');
    await wait(300);
    await opens();
    // Who is only thinking has not said anything.
    await hear('ehm');
    await wait(3_000);
    expect(lines).toHaveLength(3);
  });

  it('hears what is added or corrected while he thinks, and who wants him to stop', async () => {
    await show();
    await start();
    await hear('prenota per due');
    await wait(1_400);
    expect(lines).toHaveLength(1);
    // A cough.
    await hear('boh');
    await wait(3_000);
    expect(lines).toHaveLength(1);
    await hear('anzi per tre');
    // JARVIS was about to answer: it is still the turn of the user.
    await write('Prenoto un tavolo per due. Ti');
    await wait();
    expect(isHeard()).toBe(true);
    expect(mockAsked.length).toBeLessThanOrEqual(1);
    expect(screen.getByText('anzi per tre')).toBeOnTheScreen();
    await wait(1_400);
    expect(server.received(API.cancelRun)).toHaveLength(1);
    expect(sent()).toEqual(['prenota per due', 'anzi per tre']);

    await write('');
    await hear('fermati');
    await wait(1_400);
    expect(server.received(API.cancelRun)).toHaveLength(2);
    expect(lines).toHaveLength(2);
    expect(isHeard()).toBe(true);
    await hear('basta così grazie', true);
    await wait(700);
    expect(lines).toHaveLength(2);
    expect(isHeard()).toBe(false);
    expect(screen.getByText('Tocchi e parli')).toBeOnTheScreen();
  });

  it('waits for who is still speaking, and not longer than it has to', async () => {
    await show();
    await start();
    await voice(true);
    expect(screen.getByRole('button', { name: 'Ho finito di parlare' })).toBeOnTheScreen();
    await hear('che tempo');
    await wait(5_000);
    expect(lines).toEqual([]);
    expect(screen.getByText('che tempo')).toBeOnTheScreen();
    // Understanding them has taken some of the time to wait.
    await voice(false);
    await hear('Che tempo fa?', true, 400);
    await wait(200);
    await voice(true);
    await wait(5_000);
    expect(lines).toEqual([]);
    await voice(false);
    await hear('Che tempo fa domani?', true, 400);
    await wait(299);
    expect(lines).toEqual([]);
    await wait(1);
    expect(sent()).toEqual(['Che tempo fa domani?']);
  });

  it('waits for the last words of who says to have finished', async () => {
    await show();
    await start();
    await voice(true);
    ears().finish.mockReturnValue(true);
    await press('Ho finito di parlare');
    expect(screen.getByText('Un momento…')).toBeOnTheScreen();
    await wait(1_000);
    expect(lines).toEqual([]);
    // A slow computer understands one part at a time: this is not all.
    await hear('', false, 0);
    await hear('Che tempo', false, 0);
    await wait(5_000);
    expect(lines).toEqual([]);
    expect(useListening.getState()).toMatchObject({ words: 'Che tempo', finishing: true });
    await hear('Che tempo fa?', true, 0);
    expect(sent()).toEqual(['Che tempo fa?']);
    expect(useListening.getState()).toMatchObject({ speaking: false, words: '', finishing: false });
    await finish('Piove.');
    await wait(300);
    await opens();

    // It was only a noise: they wanted silence.
    await voice(true);
    ears().finish.mockReturnValue(true);
    await press('Ho finito di parlare');
    await hear('', true, 0);
    expect(isHeard()).toBe(false);
    expect(lines).toHaveLength(1);

    // They can also change their mind, and correct by hand what was understood.
    await press('Accendi il microfono');
    await opens();
    await voice(true);
    await hear('e domani che');
    ears().finish.mockReturnValue(true);
    await press('Ho finito di parlare');
    await touch('Spegni il microfono');
    expect(isHeard()).toBe(false);
    expect(field().props.value).toBe('e domani che');
    expect(lines).toHaveLength(1);

    // The button near the field does the same: there is no answer to interrupt.
    await dictate('');
    await press('Accendi il microfono');
    await opens();
    await voice(true);
    ears().finish.mockReturnValue(true);
    await press('Ho finito di parlare');
    expect(screen.queryByRole('button', { name: 'Interrompi JARVIS' })).toBeNull();
    await fireEvent.press(screen.getAllByRole('button', { name: 'Spegni il microfono' }).at(-1)!);
    expect(isHeard()).toBe(false);
  });

  it('is not kept listening by a noise that never ends', async () => {
    await show();
    await start();
    const noise = async (seconds: number) => {
      for (let second = 0; second < seconds; second += 10) {
        await voice(true);
        await hear('', true);
        await wait(10_000);
      }
    };
    await noise(110);
    expect(isHeard()).toBe(true);
    await noise(20);
    expect(isHeard()).toBe(false);
  });

  it('takes the microphone back at the next turn, if something else has taken it meanwhile', async () => {
    await show();
    await start();
    await hear('che tempo fa');
    await wait(1_400);
    await act(() => ears().listener.onClose(null));
    await write('Domani piove. Porta');
    await wait(1_000);
    expect(useListening.getState()).toMatchObject({ on: true, open: false, problem: null });
    expect(mockEars).toHaveLength(1);
    await finish('Domani piove. Porta l’ombrello.');
    await speaks(0);
    await hasSpoken(0);
    await hasSpoken(1);
    await wait(300);
    expect(isHeard()).toBe(true);
    expect(mockEars).toHaveLength(2);
    // When nobody is waiting for anything, it means that they have gone.
    await opens();
    await act(() => ears().listener.onClose(null));
    await wait(1_000);
    expect(useListening.getState()).toMatchObject({ on: false, open: false });
    expect(mockEars).toHaveLength(2);
  });

  it('remembers that it was given the microphone, also when it is the connection that is missing', async () => {
    const isGiven = () => AsyncStorage.getItem('ears');
    await show();
    await start();
    await act(() => ears().listener.onClose('unreachable'));
    expect(await isGiven()).toBe('given');
    await start();
    await act(() => ears().listener.onClose('refused'));
    expect(await isGiven()).toBeNull();
  });

  it('listens until the end to a voice that begins when he is about to answer', async () => {
    await show();
    await start();
    await hear('prenota per due');
    await wait(1_400);
    await voice(true);
    await write('Prenoto un tavolo. Ti');
    expect(isHeard()).toBe(true);
    // Somebody has closed a door: he goes on.
    await voice(false);
    await hear('', true, 300);
    expect(isHeard()).toBe(false);
    await finish('Prenoto un tavolo. Ti avviso io.');
    await wait(300);
    await opens();

    await hear('che ore sono');
    await wait(1_400);
    await voice(true);
    await write('Sono le dieci. E');
    await speaks(mockAsked.length - 1);
    await voice(false);
    await hear('Anzi, che giorno è?', true, 700);
    await wait();
    expect(sent()).toEqual(['prenota per due', 'che ore sono', 'Anzi, che giorno è?']);
    expect(SystemSpeech.stop).toHaveBeenCalled();

    // A noise that goes on does not make him speak with the microphone open.
    await voice(true);
    await wait(4_000);
    await write('Lunedì. E');
    expect(isHeard()).toBe(false);
  });

  it('answers who calls him, by himself', async () => {
    await show();
    await start();
    await hear('ehi Jarvis');
    await wait(1_400);
    expect(lines).toEqual([]);
    expect(mockAsked.map(({ text }) => text)).toEqual(['Sono qui, signore. Mi dica.']);
    expect(isHeard()).toBe(false);
    await speaks(0);
    await hasSpoken(0);
    await wait(300);
    expect(isHeard()).toBe(true);
  });

  it('gives a reminder when nobody is talking, and listens to what to do with it', async () => {
    const reminder: Notification = {
      id: id(700),
      kind: 'reminder',
      title: 'Promemoria',
      body: 'Chiamare il medico',
      data: { automationId: id(701) },
      readAt: null,
      createdAt: NOW,
    };
    const texts = () => mockAsked.map(({ text }) => text);
    await show();
    await start();
    await hear('che ore sono');
    await act(() => tell(reminder));
    await wait(1_400);
    // The question has left, and its answer comes first.
    expect(sent()).toEqual(['che ore sono']);
    await write('Sono');
    await wait(3_000);
    expect(texts()).toEqual([]);
    await complete('Sono le dieci.');
    await speaks(0);
    await wait(3_000);
    expect(texts()).toEqual(['Sono le dieci.']);
    await hasSpoken(0);
    await wait(300);
    await opens();
    // It is the turn of the user, who may be about to go on.
    await wait(4_000);
    expect(texts()).toEqual(['Sono le dieci.']);
    await hear('e quando arriva il treno');
    await wait(1_400);
    expect(sent().at(-1)).toBe('e quando arriva il treno');
    await finish('Alle undici.');
    await wait(300);
    await opens();
    await wait(7_000);
    expect(texts().slice(1)).toEqual([
      'Alle undici.',
      'Signore, un promemoria: Chiamare il medico',
    ]);
    await speaks(2, 9);
    expect(isHeard()).toBe(false);
    expect(screen.getByText('Un tocco e mi fermo')).toBeOnTheScreen();
    const caption = screen.getByText(/^Signore, un/, { includeHiddenElements: true });
    expect(caption).toHaveTextContent('Signore, un promemoria: Chiamare il medico');
    await hasSpoken(2);
    await wait(300);
    expect(isHeard()).toBe(true);
    await opens();
    await hear('ricordamelo tra dieci minuti');
    await wait(1_400);
    expect(sent().at(-1)).toBe('ricordamelo tra dieci minuti');
  });

  it('says no other notice to who has silenced him, with a touch or with a word', async () => {
    const give = (body: string) =>
      tell({
        id: id(710 + body.length),
        kind: 'reminder',
        title: 'Promemoria',
        body,
        data: { automationId: id(701) },
        readAt: null,
        createdAt: NOW,
      });
    const texts = () => mockAsked.map(({ text }) => text);
    const silenced = async (silence: () => Promise<unknown>) => {
      mockAsked.length = 0;
      await act(async () => {
        await give('Uno');
        await give('Quattro');
        await give('Otto');
      });
      await wait(7_000);
      await speaks(0, 9);
      await silence();
      await wait(300);
      await opens();
      await wait(20_000);
      expect(texts()).toEqual(['Signore, un promemoria: Uno']);
      expect(isHeard()).toBe(true);
    };
    mockHasMouse = true;
    await show();
    await start();
    await silenced(() => touch('Interrompi JARVIS'));
    // On a computer the microphone is open while he speaks.
    await silenced(() => hear('basta', true));
    expect(sent()).toEqual([]);
  });

  it('is not kept listening by a noise that never ends', async () => {
    await show();
    await start();
    for (let time = 0; time < 3; time += 1) {
      await wait(30_000);
      await voice(true);
      await voice(false);
      await hear('', true, 300);
      expect(isHeard()).toBe(true);
    }
    await wait(31_000);
    expect(isHeard()).toBe(false);
    expect(sent()).toEqual([]);
  });

  it('is interrupted with a touch, and then listens', async () => {
    await show();
    await start();
    await hear('raccontami una storia');
    await wait(1_400);
    await write('C’era una volta un re. E');
    await speaks(0, 3);
    expect(isHeard()).toBe(false);
    await touch('Interrompi JARVIS');
    await wait(300);
    expect(isHeard()).toBe(true);
    await opens();
    // The same touch, when there is nothing to stop, closes the microphone.
    await touch('Spegni il microfono');
    expect(isHeard()).toBe(false);
    expect(screen.getByRole('button', { name: 'Accendi il microfono' })).toBeOnTheScreen();
  });

  it('on a computer hears also who talks over him, and not himself', async () => {
    mockHasMouse = true;
    await show();
    expect(screen.getByText('Per interrompermi basta parlare.')).toBeOnTheScreen();
    await start();
    await hear('che tempo fa');
    await wait(1_400);
    const answer = 'A Torino piove tutto il giorno. Porta l’ombrello con te.';
    await write(answer);
    await complete(answer);
    await speaks(0, 9);
    expect(isHeard()).toBe(true);
    await hear('a Torino piove tutto');
    await wait(3_000);
    expect(screen.getByText('Un tocco e mi fermo')).toBeOnTheScreen();
    await hear('a Torino piove tutto e a Roma');
    expect(screen.getByText('La ascolto')).toBeOnTheScreen();
    expect(screen.getByText('e a Roma')).toBeOnTheScreen();
    await wait(1_400);
    expect(last().body).toMatchObject({ content: 'e a Roma', heard: answer.indexOf('piove') });
    // He stops, and goes on listening to who has told him so.
    await write('A Roma');
    await complete('A Roma c’è il sole. Farà caldo.');
    await speaks(mockAsked.length - 1, 7);
    await hear('basta', true);
    expect(screen.queryByText('Un tocco e mi fermo')).toBeNull();
    await wait(1_400);
    expect(isHeard()).toBe(true);
    expect(sent()).toHaveLength(2);
    // Said to nobody who is speaking, it is a way to be left alone.
    await wait(1_000);
    await hear('basta', true);
    await wait(1_400);
    expect(isHeard()).toBe(false);
    expect(mockEars).toHaveLength(1);
  });

  it('can be answered with his own words', async () => {
    await show();
    await start();
    await hear('ordina da mangiare');
    await wait(1_400);
    await finish('Preferisce la pizza o la pasta?');
    await wait(300);
    await opens();
    // The ears were closed while he spoke: it cannot be him.
    await voice(true);
    await voice(false);
    await hear('La pasta.', true, 400);
    await wait(700);
    expect(sent().at(-1)).toBe('La pasta.');

    await finish('Domani a Torino piove tutto il giorno.');
    await wait(300);
    await opens();
    const question = 'sei sicuro che domani a Torino piove tutto il giorno';
    await hear(question);
    await wait(1_400);
    expect(sent().at(-1)).toBe(question);
  });

  it.each([
    ['tell when a voice begins', true],
    ['tell only the words', false],
  ])('on a computer knows his echo from an answer, with ears that %s', async (_, tellsVoice) => {
    mockHasMouse = true;
    const hears = async (words: string) => {
      if (tellsVoice) {
        await voice(true);
        await voice(false);
      }
      await hear(words, true, tellsVoice ? 400 : 0);
    };
    await show();
    await start();
    await hears('ordina da mangiare');
    await wait(1_400);
    const question = 'Preferisce la pizza o la pasta?';
    await write(question);
    await complete(question);
    await speaks(0, 9);
    await hears('la pizza');
    // It was only him: what follows has nothing to do with it.
    expect(ears().forget).toHaveBeenCalledTimes(tellsVoice ? 2 : 1);
    await wait(2_000);
    expect(sent()).toEqual(['ordina da mangiare']);
    if (!tellsVoice) await hears('');
    await hasSpoken(0);
    await wait(tellsVoice ? 200 : 700);
    await hears('la pasta');
    await wait(1_400);
    expect(sent()).toEqual(['ordina da mangiare', 'la pasta']);
  });

  it('does not take for an answer what he says when he is called', async () => {
    mockHasMouse = true;
    await show();
    await start();
    await hear('ehi Jarvis');
    await wait(1_400);
    await speaks(0, 5);
    await hear('sono qui signore che ore sono', true);
    await wait(700);
    expect(last().body).toMatchObject({ content: 'che ore sono', heard: null });
  });

  it('hears who touches him while he is still saying hello', async () => {
    const page = await show({ finishes: false });
    await speaks(0, 5);
    expect(screen.getByText('Tocchi e parli')).toBeOnTheScreen();
    await start();
    expect(SystemSpeech.stop).toHaveBeenCalled();
    expect(isHeard()).toBe(true);
    expect(screen.getByText('La ascolto')).toBeOnTheScreen();
    await hear('che ore sono', true);
    await wait(700);
    expect(last().body).toMatchObject({ content: 'che ore sono', heard: null });
    await page.unmount();
    startOver();

    // Also where he would have listened by himself at the end: nobody has to wait for it.
    mockEars.length = 0;
    await wait(11 * 60_000);
    await show({ finishes: false });
    await speaks(0, 5);
    await wait(1_000);
    expect(mockEars).toEqual([]);
    expect(screen.getByText('Mi dica')).toBeOnTheScreen();
    await start();
    await wait(1_000);
    expect(mockEars).toHaveLength(1);
    expect(isHeard()).toBe(true);
  });

  it('listens from the beginning where the microphone has already been given', async () => {
    await AsyncStorage.setItem('ears', 'given');
    const page = await show();
    expect(greeting).toBe('Buongiorno, signore. Mi dica.');
    await wait(300);
    expect(isHeard()).toBe(true);
    await opens();
    await hear('ciao come stai');
    await wait(1_400);
    expect(sent()).toEqual(['ciao come stai']);
    await page.unmount();

    // A browser that wants a touch before it lets JARVIS speak will have it first.
    mockCanStart = false;
    mockEars.length = 0;
    await show();
    await wait(1_000);
    expect(mockEars).toEqual([]);
  });

  it('says why he cannot hear, and how to talk all the same', async () => {
    const phone = jest.replaceProperty(Platform, 'OS', 'web' as never);
    await AsyncStorage.setItem('ears', 'given');
    mockCanStart = false;
    const page = await show();
    await press('Parla con JARVIS');
    await act(() => ears().listener.onClose('refused'));
    await wait();
    expect(screen.getByText(/^Il browser non mi lascia usare il microfono/)).toBeOnTheScreen();
    expect(screen.getByText(/microfono della tastiera/)).toBeOnTheScreen();
    expect(await AsyncStorage.getItem('ears')).toBeNull();
    // It can be tried again.
    await press('Accendi il microfono');
    expect(screen.queryByText(/^Il browser non mi lascia/)).toBeNull();
    await act(() => ears().listener.onClose('noMicrophone'));
    expect(screen.getByText('Non trovo nessun microfono.')).toBeOnTheScreen();
    await page.unmount();
    phone.restore();

    queryClient.clear();
    server.on(API.getCapabilities, { ...capabilities, ai: 'claude', standalone: true });
    await show();
    expect(screen.queryByText('Non trovo nessun microfono.')).toBeNull();
    await press('Parla con JARVIS');
    await act(() => ears().listener.onClose('refused'));
    expect(await screen.findByText(/^Qui non posso usare il microfono/)).toBeOnTheScreen();
    // Nobody was speaking: there is nothing to explain.
    await press('Accendi il microfono');
    await act(() => ears().listener.onClose(null));
    expect(screen.getByText('Tocchi e parli')).toBeOnTheScreen();
    expect(screen.queryByText(/^Qui non posso/)).toBeNull();
  });

  it('leaves the microphone to the keyboard of who touches the field, and gives back what did not leave', async () => {
    server.on(API.createConversation, () => {
      throw new AppError('quota_exceeded', 'Hai finito le risposte di oggi');
    });
    await show();
    await start();
    await hear('che tempo fa');
    await wait(1_400);
    expect(field().props.value).toBe('che tempo fa');
    // It is there to be sent again, by hand.
    expect(isHeard()).toBe(false);

    await dictate('');
    await press('Accendi il microfono');
    expect(isHeard()).toBe(true);
    await fireEvent(field(), 'pressIn');
    expect(isHeard()).toBe(false);
    // What was said until then is there to be corrected, whoever closes the microphone.
    await press('Accendi il microfono');
    await hear('domani alle');
    await fireEvent(field(), 'pressIn');
    expect(field().props.value).toBe('domani alle');
    await dictate('');
    await press('Accendi il microfono');
    await hear('domani alle nove');
    await press('Spegni il microfono');
    expect(field().props.value).toBe('domani alle nove');
    await dictate('');
    await press('Accendi il microfono');
    await hear('domani alle dieci');
    await act(() => ears().listener.onClose('unreachable'));
    expect(field().props.value).toBe('domani alle dieci');
    expect(screen.getByText(/^Per capire la sua voce ho bisogno del computer/)).toBeOnTheScreen();
    await dictate('');
    await press('Accendi il microfono');
    await dictate('scrivo');
    expect(isHeard()).toBe(false);
    expect(screen.getByRole('button', { name: 'Invia' })).toBeOnTheScreen();
  });

  it('is not heard while the page is hidden, nor after a long silence', async () => {
    const change = jest.spyOn(AppState, 'addEventListener');
    await show();
    const goes = (state: 'active' | 'background') =>
      act(() => change.mock.calls.forEach(([, listener]) => listener(state)));
    await start();
    await goes('background');
    expect(isHeard()).toBe(false);
    await wait(60_000);
    await goes('active');
    await wait(300);
    expect(isHeard()).toBe(true);
    await hear('che tempo');
    await goes('background');
    expect(field().props.value).toBe('che tempo');
    await wait(180_000);
    await goes('active');
    await wait(1_000);
    expect(isHeard()).toBe(false);
    await dictate('');

    await start();
    await wait(119_000);
    await hear('ehm');
    await wait(119_000);
    expect(isHeard()).toBe(true);
    await wait(2_000);
    expect(isHeard()).toBe(false);
    expect(screen.getByText('Tocchi e parli')).toBeOnTheScreen();
  });

  it('offers ears of his own where nobody hears', async () => {
    const know = (ears: 'absent' | 'ready' | null) => {
      queryClient.clear();
      server.on(API.getCapabilities, { ...capabilities, ai: 'claude', ears });
    };
    const offer = () => screen.queryByRole('button', { name: 'Attiva l’ascolto privato' });
    // The browser hears well enough, until it does not.
    know('absent');
    const page = await show();
    await start();
    expect(offer()).toBeNull();
    await act(() => ears().listener.onClose('off'));
    await press('Attiva l’ascolto privato');
    expect(mockRouter.push).toHaveBeenCalledWith('/settings/voice');
    // They would need the microphone too.
    for (const why of ['refused', 'noMicrophone'] as const) {
      await start();
      await act(() => ears().listener.onClose(why));
      expect(offer()).toBeNull();
    }
    await page.unmount();

    mockCanHear = false;
    const deaf = await show();
    expect(offer()).toBeOnTheScreen();
    await deaf.unmount();
    // There is no computer to have them on.
    know(null);
    await show();
    expect(offer()).toBeNull();
  });

  it('is silent while something waits for a touch', async () => {
    await show();
    await start();
    await hear('scrivi ad Anna');
    await wait(1_400);
    await act(() =>
      last().say({ type: 'run.approval_required', runId: last().runId, approvals: [] }),
    );
    await wait(1_000);
    expect(isHeard()).toBe(false);
    for (const [index] of mockAsked.entries()) {
      await speaks(index);
      await hasSpoken(index);
    }
    await wait(1_000);
    expect(isHeard()).toBe(false);
  });
});

describe('the words under the nucleus', () => {
  const words =
    'Domani a Torino piove tutto il giorno, con una pausa nel primo pomeriggio, e la sera farà anche freddo: conviene coprirsi.';

  it('come a part at a time, lit up to the word being said', () => {
    const first = captionAt(words, 0);
    expect(first.said).toBe('Domani');
    expect(`${first.said}${first.next}`).toBe('Domani a Torino piove tutto il giorno,');
    expect(captionAt(words, words.indexOf('piove')).said).toBe('Domani a Torino piove');
    const second = captionAt(words, words.indexOf('con una'));
    expect(second.said).toBe('con');
    const rest =
      'con una pausa nel primo pomeriggio, e la sera farà anche freddo: conviene coprirsi.';
    expect(`${second.said}${second.next}`).toBe(rest);
    expect(captionAt(words, words.length)).toEqual({ said: rest, next: '' });
  });

  it('keep every word, also of a long text without signs or of more lines', () => {
    const many = Array.from({ length: 80 }, (_, index) => `parola${index}`).join(' ');
    const long = `${many}\nAltra riga.`;
    const parts = new Set(
      Array.from({ length: long.length }, (_, said) => {
        const { said: lit, next } = captionAt(long, said);
        return `${lit}${next}`.trim();
      }),
    );
    expect([...parts].join(' ')).toBe(long.replace('\n', ' '));
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(84);
    expect(captionAt('', 0)).toEqual({ said: '', next: '' });
    expect(captionAt('a'.repeat(200), 0).said.length).toBeLessThanOrEqual(84);
  });
});
