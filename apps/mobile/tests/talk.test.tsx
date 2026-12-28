import { AppError } from '@jarvis/shared';
import {
  API,
  DEFAULT_SETTINGS,
  NO_CITATIONS,
  type Approval,
  type Conversation,
  type Message,
  type RunEvent,
  type UserSettings,
} from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type * as SystemSpeech from 'expo-speech';
import type * as React from 'react';
import type * as SafeArea from 'react-native-safe-area-context';
import { DialogHost } from '@/components/feedback';
import { Talk } from '@/components/talk';
import { i18n } from '@/i18n';
import { keyOf, queryClient } from '@/services/query';
import { api, endSession } from '@/services/session';
import { stopSpeaking } from '@/services/speech';
import { captionAt } from '@/services/voice/caption';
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
jest.mock('@/services/voice/platform', () => ({ hasMouse: false }));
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
const show = async () => {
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
  await act(() => mockAsked.splice(0).forEach(({ options }) => options.onDone?.()));
  return page;
};
const field = () => screen.getByLabelText('Parla o scrivi a JARVIS');
const dictate = (words: string) => fireEvent.changeText(field(), words);
const press = async (name: string) => {
  await fireEvent.press(screen.getByRole('button', { name }));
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
    await press('Interrompi JARVIS');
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
