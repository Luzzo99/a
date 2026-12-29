import {
  API,
  DEFAULT_SETTINGS,
  type Approval,
  type Notification,
  type NotificationKind,
  type UserEvent,
  type UserSettings,
} from '@jarvis/types';
import type * as SystemSpeech from 'expo-speech';
import { AccessibilityInfo, AppState } from 'react-native';
import { i18n } from '@/i18n';
import { readCapabilities } from '@/services/capabilities';
import type * as Events from '@/services/events';
import { keyOf, queryClient } from '@/services/query';
import { endSession, useSession } from '@/services/session';
import { speak, stopSpeaking, useSpeech } from '@/services/speech';
import { newSpeaker } from '@/services/voice/floor';
import { dropNotices, tell } from '@/services/voice/notices';
import { setAloud } from '@/services/voice/talk';
import { useFeedback } from '@/stores/feedback';
import { capabilities, signIn, user } from './support';

const mockAsked: { text: string; options: SystemSpeech.SpeechOptions }[] = [];
jest.mock('expo-speech', () => ({
  speak: (text: string, options: SystemSpeech.SpeechOptions) => mockAsked.push({ text, options }),
  stop: jest.fn(),
}));
let mockCanStart = true;
jest.mock('@/services/sound', () => ({
  ...jest.requireActual<object>('@/services/sound'),
  canStartAlone: () => mockCanStart,
}));
let mockTimezone = 'Europe/Rome';
jest.mock('@/services/device', () => ({
  ...jest.requireActual<object>('@/services/device'),
  deviceTimezone: () => mockTimezone,
}));
type Listener = (event: UserEvent) => void;
jest.mock('@/services/events', () => {
  const listeners = new Set<Listener>();
  return {
    ...jest.requireActual<typeof Events>('@/services/events'),
    onUserEvent: (listener: Listener) => void listeners.add(listener),
    arrive: (event: UserEvent) => listeners.forEach((listener) => listener(event)),
  };
});
const { arrive } = jest.requireMock<{ arrive: Listener }>('@/services/events');

/** Ten in the morning in Rome. */
const NOW = '2026-06-01T08:00:00.000Z';
let made = 0;
const notice = (
  body: string,
  { kind = 'reminder', title = 'Promemoria', data = {} }: Partial<Notification> = {},
): Notification => ({
  id: `5d1a3f9e-6c0b-4b3e-9a55-${String((made += 1)).padStart(12, '0')}`,
  kind,
  title,
  body,
  data,
  readAt: null,
  createdAt: NOW,
});
const settings = (change: Partial<UserSettings> = {}) =>
  queryClient.setQueryData(keyOf(API.getSettings), { ...DEFAULT_SETTINGS, ...change });

const wait = (ms: number) => jest.advanceTimersByTimeAsync(ms);
const said = () => mockAsked.map(({ text }) => text);
/** The voice says all it was given. */
const begin = () => mockAsked.at(-1)?.options.onStart?.();
const finish = async () => {
  begin();
  await wait(1_000);
  mockAsked.at(-1)?.options.onDone?.();
};
const shown = () => useFeedback.getState().toasts.map(({ text }) => text);

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(NOW) });
  await i18n.changeLanguage('it');
  AppState.currentState = 'active';
  mockCanStart = true;
  mockAsked.length = 0;
  useFeedback.setState({ toasts: [] });
  await signIn('notices', 600);
  server.reset();
  server.on(API.getCapabilities, capabilities);
  await readCapabilities();
  settings();
});
afterEach(async () => {
  // Nothing that was waiting goes on after who it was for has left.
  await endSession();
  jest.useRealTimers();
  queryClient.clear();
});

describe('a notice', () => {
  it('is said after a moment of silence, and stays in front of who hears it', async () => {
    void tell(notice('Chiamare il medico'));
    expect(shown()).toEqual(['Promemoria\nChiamare il medico']);
    await wait(1_000);
    expect(said()).toEqual([]);
    await wait(1_000);
    expect(said()).toEqual(['Signore, un promemoria: Chiamare il medico']);
    const { until } = useFeedback.getState().toasts[0]!;
    let isOver = false;
    void until?.then(() => (isOver = true));
    await wait(500);
    expect(isOver).toBe(false);
    await finish();
    await wait(0);
    expect(isOver).toBe(true);
    // Once is enough.
    await wait(60_000);
    expect(said()).toHaveLength(1);
  });

  it('waits for who is talking to finish', async () => {
    const isTalking = newSpeaker();
    isTalking(true);
    void tell(notice('Chiamare il medico'));
    await wait(10_000);
    // An answer begins as soon as the user has finished.
    isTalking(false);
    speak('answer', 'Domani piove.');
    await wait(0);
    begin();
    await wait(10_000);
    expect(said()).toEqual(['Domani piove.']);
    await finish();
    await wait(900);
    expect(said()).toHaveLength(1);
    await wait(1_000);
    expect(said()).toHaveLength(2);
  });

  it.each([
    [
      'its title, when there is nothing else',
      notice('', { title: 'Medicina' }),
      'un promemoria: Medicina',
    ],
    [
      'an appointment, with when and where',
      notice('Oggi alle 15:30 · Via Roma 3', {
        title: 'Dentista',
        data: { appointmentId: 'a', day: '2026-06-01' },
      }),
      'un impegno: Dentista. Oggi alle 15:30, Via Roma 3',
    ],
    [
      'what waits for a confirmation',
      notice('Creare un’attività: «Pane»', {
        kind: 'approval',
        title: 'JARVIS chiede una conferma',
        data: { approvalId: 'a' },
      }),
      'mi serve una conferma: Creare un’attività: «Pane»',
    ],
    [
      'that something has to be read, when it is long',
      notice(`Eseguire in negozio: ${'Get-ChildItem -Recurse | '.repeat(8)}`, {
        kind: 'approval',
        data: { approvalId: 'a' },
      }),
      'mi serve una sua conferma, signore.',
    ],
    [
      'that something has to be read, when it has more lines',
      notice('Eseguire in negozio: cd app\npnpm test', {
        kind: 'approval',
        data: { approvalId: 'a' },
      }),
      'mi serve una sua conferma, signore.',
    ],
    [
      'a plan to look at',
      notice('Da controllare e approvare: il viaggio', {
        kind: 'approval',
        title: 'Il piano è pronto',
      }),
      'il piano è pronto. Da controllare e approvare: il viaggio',
    ],
    [
      'an alarm, whose details are to be read',
      notice('Da un iPhone. Se non sei stato tu, cambia la password.', {
        kind: 'security',
        title: 'Nuovo accesso',
      }),
      'un avviso di sicurezza: nuovo accesso.',
    ],
    [
      'the whole sentences of a result',
      notice('Ho confrontato tre voli. Il migliore parte alle 9. Gli altri due invece han…', {
        kind: 'goal',
        title: 'Obiettivo completato',
      }),
      'obiettivo completato. Ho confrontato tre voli. Il migliore parte alle 9.',
    ],
    [
      'only what happened, when no sentence is whole',
      notice('Ho scritto al dott. Rossi per spostare la visita di lunedì, che non era più…', {
        kind: 'goal',
        title: 'Obiettivo completato',
      }),
      'obiettivo completato.',
    ],
    [
      'a name as it is written',
      notice('Le prove passano.', { kind: 'computer', title: 'PC: lavoro finito' }),
      'PC: lavoro finito. Le prove passano.',
    ],
  ])('says %s', async (_what, given, words) => {
    void tell(given);
    await wait(2_000);
    // A voice is given a sentence in advance.
    const all = said().join(' ');
    expect(all).toBe(
      words.startsWith('mi serve una sua')
        ? 'Mi serve una sua conferma, signore.'
        : `Signore, ${words}`,
    );
  });

  it('tells the whole day where the notification only announces it', async () => {
    const text = 'Buongiorno, signore. Oggi ha un impegno: alle 15 il dentista.';
    server.on(API.getBriefing, { date: '2026-06-01', title: 'Oggi', short: 'Un impegno', text });
    const day = () => notice('Un impegno', { title: 'La giornata', data: { day: '2026-06-01' } });
    void tell(day());
    await wait(2_000);
    expect(said().join(' ')).toBe(text);
    stopSpeaking();

    mockAsked.length = 0;
    server.offline = true;
    void tell(day());
    await wait(10_000);
    expect(said()).toEqual(['Signore, un promemoria: Un impegno']);
    server.offline = false;
  });

  it('calls the user as they want, also when that is known only later', async () => {
    queryClient.removeQueries({ queryKey: keyOf(API.getSettings) });
    void tell(notice('Annaffiare'));
    await wait(5_000);
    expect(said()).toEqual([]);
    settings({ personality: { style: 'friendly', formal: false, address: '' } });
    await wait(2_000);
    expect(said()).toEqual([`${user.displayName}, un promemoria: Annaffiare`]);
  });

  it('is only written for who wants silence, or not to know', async () => {
    const { voice, notifications } = DEFAULT_SETTINGS;
    const isSaid = async (change: Partial<UserSettings>, kind: NotificationKind = 'reminder') => {
      settings(change);
      mockAsked.length = 0;
      void tell(notice('Annaffiare', { kind }));
      expect(shown()).toEqual(['Promemoria\nAnnaffiare']);
      await wait(2_000);
      stopSpeaking();
      return said().length > 0;
    };
    expect(await isSaid({})).toBe(true);
    expect(await isSaid({ voice: { ...voice, speakReplies: false } })).toBe(false);
    expect(await isSaid({ voice: { ...voice, speakNotices: false } })).toBe(false);
    const goals = { notifications: { ...notifications, goals: false } };
    expect(await isSaid(goals, 'computer')).toBe(false);
    expect(await isSaid(goals)).toBe(true);
    const quietHours = { enabled: true, start: '09:30', end: '10:30' };
    expect(await isSaid({ notifications: { ...notifications, quietHours } })).toBe(false);
    // Until the server says where the user is, the phone knows.
    const { user: known } = useSession.getState();
    useSession.setState({ user: null });
    expect(await isSaid({ notifications: { ...notifications, quietHours } })).toBe(false);
    mockTimezone = 'Asia/Tokyo';
    expect(await isSaid({ notifications: { ...notifications, quietHours } })).toBe(true);
    mockTimezone = 'Europe/Rome';
    useSession.setState({ user: known });
    expect(await isSaid({}, 'device_command')).toBe(false);
    setAloud(false);
    expect(await isSaid({})).toBe(false);
    setAloud(true);
    expect(await isSaid({})).toBe(true);
  });

  it('is said at the first touch by who could not begin before, if it is still news', async () => {
    mockCanStart = false;
    void tell(notice('Annaffiare'));
    await wait(120_000);
    void tell(notice('Chiamare il medico'));
    await wait(120_000);
    expect(said()).toEqual([]);
    mockCanStart = true;
    await wait(2_000);
    expect(said()).toEqual(['Signore, un promemoria: Chiamare il medico']);
  });

  it('waits for the app to be in front of the user', async () => {
    AppState.currentState = 'background';
    void tell(notice('Annaffiare'));
    await wait(5_000);
    expect(said()).toEqual([]);
    AppState.currentState = 'active';
    await wait(2_000);
    expect(said()).toHaveLength(1);
  });

  it('is silenced by a touch, which leads where it says', async () => {
    const open = jest.fn();
    void tell(notice('Annaffiare'), { open });
    await wait(2_000);
    expect(useSpeech.getState().messageId).not.toBeNull();
    useFeedback.getState().toasts[0]?.onPress?.();
    expect(open).toHaveBeenCalledTimes(1);
    expect(useSpeech.getState().messageId).toBeNull();

    // Who has already read it does not need to hear it.
    useFeedback.setState({ toasts: [] });
    void tell(notice('Chiamare il medico'), { open });
    useFeedback.getState().toasts[0]?.onPress?.();
    await wait(5_000);
    expect(open).toHaveBeenCalledTimes(2);
    expect(said()).toHaveLength(1);
  });

  it('is not told any more to who has left while the day was being read', async () => {
    let answer: () => void = () => undefined;
    const text = 'Oggi ha un impegno.';
    server.on(
      API.getBriefing,
      () =>
        new Promise((resolve) => {
          answer = () => resolve({ date: '2026-06-01', title: 'Oggi', short: 'Un impegno', text });
        }),
    );
    void tell(notice('Un impegno', { data: { day: '2026-06-01' } }));
    await wait(100);
    await endSession();
    await signIn('somebody else', 600);
    useSession.setState({ user: { ...user, id: '5d1a3f9e-6c0b-4b3e-9a55-0000000000ee' } });
    settings();
    answer();
    await wait(10_000);
    expect(said()).toEqual([]);
  });

  it('is of no use once somebody has decided, here or elsewhere', async () => {
    const resolve = (id: string) =>
      arrive({ type: 'approval.resolved', approval: { id } as Approval, voiceOutput: null });
    const ask = (approvalId: string) =>
      void tell(notice('Creare un’attività', { kind: 'approval', data: { approvalId } }));
    ask('one');
    ask('two');
    resolve('one');
    await wait(2_000);
    expect(said()).toHaveLength(1);
    begin();
    resolve('one');
    expect(useSpeech.getState().messageId).not.toBeNull();
    resolve('two');
    expect(useSpeech.getState().messageId).toBeNull();
    await wait(10_000);
    expect(said()).toHaveLength(1);
  });

  it('is left to the voice by the screen reader, unless the voice could not say it', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    const toasts = () => useFeedback.getState().toasts.map(({ isSaid }) => isSaid);
    void tell(notice('Annaffiare'));
    expect(toasts()).toEqual([true]);
    await wait(2_000);
    await finish();
    await wait(200_000);
    expect(announce).not.toHaveBeenCalled();

    // Somebody has been talking all the time.
    const isTalking = newSpeaker();
    isTalking(true);
    void tell(notice('Chiamare il medico'));
    await wait(200_000);
    isTalking(false);
    expect(announce.mock.calls).toEqual([['Promemoria\nChiamare il medico']]);

    // Here the screen reader was the first.
    mockCanStart = false;
    useFeedback.setState({ toasts: [] });
    void tell(notice('Cenare'));
    expect(toasts()).toEqual([false]);
    await wait(200_000);
    expect(announce).toHaveBeenCalledTimes(1);
    announce.mockRestore();
  });

  it('is read by the screen reader during a call, and said as well if the call ends soon', async () => {
    const isOnCall = newSpeaker({ isLong: true });
    isOnCall(true);
    void tell(notice('Uscire'));
    expect(useFeedback.getState().toasts[0]?.isSaid).toBe(false);
    await wait(10_000);
    expect(said()).toEqual([]);
    isOnCall(false);
    await wait(2_000);
    expect(said()).toEqual(['Signore, un promemoria: Uscire']);
  });

  it('does not appear again at once where it is written already', async () => {
    void tell(notice('Annaffiare'), { isWritten: true });
    expect(shown()).toEqual([]);
    await wait(2_000);
    expect(said()).toHaveLength(1);
    expect(shown()).toEqual(['Promemoria\nAnnaffiare']);
  });
});

it('says no other for who has just silenced him, until something new happens', async () => {
  const quiet = async (silence: () => void) => {
    mockAsked.length = 0;
    useFeedback.setState({ toasts: [] });
    for (const body of ['Uno', 'Due', 'Tre']) void tell(notice(body));
    await wait(2_000);
    begin();
    silence();
    await wait(30_000);
    expect(said()).toEqual(['Signore, un promemoria: Uno']);
    void tell(notice('Quattro'));
    await wait(2_000);
    expect(said().at(-1)).toBe('Signore, un promemoria: Quattro');
    stopSpeaking();
    await wait(1_000);
  };
  await quiet(() => {
    dropNotices();
    stopSpeaking();
  });
  // The one that is being said, touched where it is written, which has just come back in front.
  await quiet(() => useFeedback.getState().toasts.at(-1)?.onPress?.());

  // Another one is only read before its time.
  mockAsked.length = 0;
  useFeedback.setState({ toasts: [] });
  for (const body of ['Uno', 'Due', 'Tre']) void tell(notice(body));
  await wait(2_000);
  begin();
  useFeedback
    .getState()
    .toasts.find(({ text }) => text.endsWith('Due'))
    ?.onPress?.();
  await finish();
  await wait(2_000);
  expect(said()).toEqual(['Signore, un promemoria: Uno', 'Signore, un promemoria: Tre']);
});

it('of many notices says some, and how many the others are', async () => {
  for (const body of ['Uno', 'Due', 'Tre', 'Quattro', 'Cinque']) void tell(notice(body));
  for (let turn = 0; turn < 6; turn += 1) {
    await wait(2_500);
    await finish();
  }
  expect(said()).toEqual([
    'Signore, un promemoria: Uno',
    'Signore, un promemoria: Due',
    'Signore, un promemoria: Tre',
    'Signore, ci sono altri 2 avvisi: sono tra le notifiche.',
  ]);
  // It is not a rule for the rest of the day.
  void tell(notice('Sei'));
  await wait(2_500);
  expect(said().at(-1)).toBe('Signore, un promemoria: Sei');
});
