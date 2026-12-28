import { AppError } from '@jarvis/shared';
import { API, DEFAULT_SETTINGS, type VoiceName } from '@jarvis/types';
import * as SystemSpeech from 'expo-speech';
import { i18n } from '@/i18n';
import { readCapabilitiesAgain } from '@/services/capabilities';
import { keyOf, queryClient } from '@/services/query';
import { api } from '@/services/session';
import {
  canSpeak,
  createReader,
  speak,
  speakAnyway,
  stopSpeaking,
  useSpeech,
} from '@/services/speech';
import { useDeviceVoice } from '@/services/voice/device-voice';
import { readAlong } from '@/services/voice/read-along';
import { useChat, type LiveRun } from '@/stores/chat';
import { useFeedback } from '@/stores/feedback';
import { players } from './fakes/audio';
import { capabilities, settle, signIn } from './support';

/** What the system was asked to say, with what it tells while it does it. */
interface Asked {
  text: string;
  options: SystemSpeech.SpeechOptions & { onBoundary: (event: { charIndex: number }) => void };
}
const mockAsked: Asked[] = [];
jest.mock('expo-speech', () => ({
  speak: jest.fn((text: string, options: Asked['options']) => mockAsked.push({ text, options })),
  stop: jest.fn(),
}));
let mockReason: 'refused' | 'mute' | null = null;
jest.mock('@/services/sound', () => ({
  ...jest.requireActual<object>('@/services/sound'),
  whySilent: () => mockReason,
  isRefusal: (error: unknown) => String(error).includes('NotAllowedError'),
}));
const mockFiles = new Set<string>();
jest.mock('expo-file-system', () => ({
  Paths: { cache: 'file:///cache' },
  File: class {
    readonly uri: string;
    constructor(folder: string, name: string) {
      this.uri = `${folder}/${name}`;
    }
    create = () => mockFiles.add(this.uri);
    write = () => undefined;
    delete = () => mockFiles.delete(this.uri);
  },
}));

const withServer = { voice: 'cedar', speed: 1 } as const;
const reading = () => useSpeech.getState().messageId;
const asked = () => mockAsked.map(({ text }) => text);
/** The system says a line, or a part of it. */
const begin = (index: number) => mockAsked[index]?.options.onStart?.();
const reach = (index: number, character: number) =>
  mockAsked[index]?.options.onBoundary({ charIndex: character });
const finish = (index: number) => mockAsked[index]?.options.onDone?.();

beforeAll(async () => {
  await i18n.changeLanguage('it');
  await signIn();
});
beforeEach(() => {
  stopSpeaking();
  mockAsked.length = 0;
  mockReason = null;
  players.length = 0;
  server.reset();
  server.on(API.speak);
  useFeedback.setState({ toasts: [] });
  jest.mocked(SystemSpeech.stop).mockClear();
});
afterAll(() => {
  stopSpeaking();
  queryClient.clear();
});

describe('reading an answer with the voice of the server', () => {
  it('leaves no file behind', async () => {
    speak('one', '**Buongiorno**', { ...withServer, voice: 'verse' });
    expect(reading()).toBe('one');
    await settle();
    expect(server.received(API.speak)[0]?.body).toEqual({ text: 'Buongiorno', voice: 'verse' });
    expect(players).toMatchObject([{ playing: true, uri: expect.stringMatching(/\.mp3$/) }]);
    expect(mockFiles.size).toBe(1);
    players[0]?.finish();
    expect(reading()).toBeNull();
    expect(mockFiles.size).toBe(0);
  });

  it('asks for what follows while it is still speaking, in bigger pieces', async () => {
    const paragraphs = Array.from(
      { length: 6 },
      (_, index) => `Paragrafo ${index}. ${'a '.repeat(90)}`,
    );
    speak('one', paragraphs.join('\n\n'), withServer);
    await settle();
    const texts = () => server.received(API.speak).map(({ body }) => body.text);
    expect(texts()).toHaveLength(2);
    expect(texts()[0]).toMatch(/^Paragrafo 0\. [a ]+$/);
    expect(texts()[1]).toMatch(/^Paragrafo 1.*\nParagrafo 2.*\nParagrafo 3[^\n]+$/s);
    // The second one waits for its turn.
    expect(players).toHaveLength(1);
    players[0]?.finish();
    await settle();
    expect(players).toHaveLength(2);
    expect(texts()).toHaveLength(3);
    stopSpeaking();
    expect(mockFiles.size).toBe(0);
    expect(players[1]).toMatchObject({ removed: true });
  });

  it('says it when the phone cannot play the voice', async () => {
    speak('one', 'Buongiorno', withServer);
    await settle();
    players[0]?.finish('Formato non riconosciuto');
    expect(reading()).toBeNull();
    expect(mockFiles.size).toBe(0);
    expect(useFeedback.getState().toasts[0]?.text).toBe(
      'Non riesco a leggere questa risposta ad alta voce',
    );
  });

  it('reads one message at a time', async () => {
    speak('one', 'Uno', withServer);
    await settle();
    speak('two', 'Due', withServer);
    await settle();
    expect(players).toMatchObject([
      { removed: true, playing: false },
      { removed: false, playing: true },
    ]);
    expect(reading()).toBe('two');
  });

  it('stays silent when it is stopped before the voice arrives', async () => {
    speak('one', 'Uno', withServer);
    stopSpeaking();
    await settle();
    expect(players).toEqual([]);
    expect(useFeedback.getState().toasts).toEqual([]);
  });

  it('does nothing for an answer without words, and explains a failure', async () => {
    speak('one', '```js\nlet a;\n```', withServer);
    expect(server.requests).toEqual([]);
    expect(reading()).toBeNull();
    server.on(API.speak, () => {
      throw new AppError('quota_exceeded', 'Hai finito i minuti di oggi');
    });
    speak('two', 'Due', withServer);
    await settle();
    expect(reading()).toBeNull();
    expect(useFeedback.getState().toasts[0]?.text).toBe('Hai finito i minuti di oggi');
  });
});

describe('reading an answer with a natural voice', () => {
  /** A second of voice. */
  const recording = { data: new ArrayBuffer(44 + 88_200), mimeType: 'audio/wav' };
  const choose = (voice: VoiceName) =>
    queryClient.setQueryData(keyOf(API.getSettings), {
      ...DEFAULT_SETTINGS,
      voice: { ...DEFAULT_SETTINGS.voice, voice },
    });
  const texts = () => server.received(API.speak).map(({ body }) => body.text);
  beforeEach(async () => {
    server.on(API.getCapabilities, { ...capabilities, naturalVoice: 'ready' });
    await readCapabilitiesAgain();
  });
  afterEach(() => {
    jest.restoreAllMocks();
    queryClient.clear();
  });

  it('uses the one that was chosen, when it is one of these', async () => {
    const heard = async (voice: VoiceName) => {
      choose(voice);
      speak('one', 'Buongiorno');
      await settle();
      return server.received(API.speak).at(-1)?.body.voice;
    };
    expect(await heard('m2')).toBe('m2');
    // Who had never chosen has one of those of OpenAI, which are not here.
    expect(await heard('cedar')).toBe('m3');
    expect(asked()).toEqual([]);
    await heard('device');
    expect(asked()).toEqual(['Buongiorno']);
    expect(server.received(API.speak)).toHaveLength(2);
    expect(canSpeak()).toBe(true);
  });

  it('begins with a few words, and then takes more of them at a time', async () => {
    const sentence =
      'Domani la aspettano tre impegni importanti, tutti nella stessa zona della città';
    speak('one', `${Array.from({ length: 6 }, () => sentence).join(', ')}.`);
    for (let index = 0; index < 5; index += 1) {
      await settle();
      players[index]?.finish();
    }
    await settle();
    const lengths = texts().map(({ length }) => length);
    expect(lengths[0]).toBeLessThanOrEqual(80);
    expect(Math.max(...lengths)).toBeGreaterThan(80);
    expect(Math.max(...lengths)).toBeLessThanOrEqual(220);
    // Where one would take breath anyway.
    for (const text of texts()) expect(text).toMatch(/[,.]$/);
  });

  it('follows the words for as long as the recording really lasts', async () => {
    jest.spyOn(api, 'download').mockResolvedValue(recording);
    jest.useFakeTimers();
    try {
      speak('one', 'Una frase detta in un secondo solo, di quelle svelte');
      await jest.advanceTimersByTimeAsync(0);
      await settle();
      expect(players).toMatchObject([{ playing: true, uri: expect.stringMatching(/\.wav$/) }]);
      await jest.advanceTimersByTimeAsync(1_100);
      const { said, words } = useSpeech.getState();
      expect(said).toBe(words.lastIndexOf(' ') + 1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('gives way to the voice of the phone when it cannot go on', async () => {
    speak('one', 'Prima.\nSeconda.\nTerza.');
    await settle();
    server.on(API.speak, () => {
      throw new AppError('internal_error', 'La voce naturale si è fermata');
    });
    players[0]?.finish();
    await settle();
    players[1]?.finish('Formato non riconosciuto');
    await settle();
    expect(asked()).toEqual(['Seconda.\nTerza.']);
    expect(reading()).toBe('one');
    expect(useFeedback.getState().toasts).toEqual([]);
    begin(0);
    finish(0);
    expect(reading()).toBeNull();
  });

  it('is not waited for too long', async () => {
    jest.spyOn(api, 'download').mockReturnValue(new Promise(() => undefined));
    jest.useFakeTimers();
    try {
      speak('one', 'Buongiorno');
      await jest.advanceTimersByTimeAsync(29_000);
      expect(asked()).toEqual([]);
      await jest.advanceTimersByTimeAsync(2_000);
      expect(asked()).toEqual(['Buongiorno']);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('reading an answer with the voice of the phone', () => {
  it('uses the speed of the settings and the voice chosen on this device', () => {
    queryClient.setQueryData(keyOf(API.getSettings), {
      ...DEFAULT_SETTINGS,
      voice: { ...DEFAULT_SETTINGS.voice, speed: 1.25 },
    });
    speak('one', 'Buongiorno');
    expect(server.requests).toEqual([]);
    expect(mockAsked[0]?.options).toMatchObject({ language: 'it-IT', rate: 1.25 });
    // The system knows which voice the user prefers.
    expect(mockAsked[0]?.options).not.toHaveProperty('voice');
    const luca = { identifier: 'luca' } as SystemSpeech.Voice;
    useDeviceVoice.setState({ suited: { 'it-IT': luca } });
    speak('two', 'Buongiorno');
    expect(mockAsked[1]?.options).toMatchObject({ voice: 'luca' });
    useDeviceVoice.setState({ chosen: { 'it-IT': 'federica' } });
    speak('three', 'Buongiorno');
    expect(mockAsked[2]?.options).toMatchObject({ voice: 'federica' });
    useDeviceVoice.setState({ chosen: {}, suited: {} });
  });

  it('gives it one sentence in advance, so that there are no silences', () => {
    const reader = createReader('one');
    reader.write('Prima frase', false);
    expect(asked()).toEqual([]);
    expect(reading()).toBeNull();
    reader.write('Prima frase. Seconda', false);
    expect(asked()).toEqual(['Prima frase.']);
    reader.write('Prima frase. Seconda frase. Terza frase. Quarta', false);
    expect(asked()).toEqual(['Prima frase.', 'Seconda frase. Terza frase.']);
    begin(0);
    expect(useSpeech.getState()).toMatchObject({
      messageId: 'one',
      words: 'Prima frase.',
      said: 0,
    });
    finish(0);
    begin(1);
    finish(1);
    // Everything has been said, and the rest is still being written.
    expect(useSpeech.getState()).toMatchObject({ messageId: 'one', words: '' });
    reader.write('Prima frase. Seconda frase. Terza frase. Quarta e ultima', true, 'message');
    expect(asked().at(-1)).toBe('Quarta e ultima');
    expect(reading()).toBe('message');
    begin(2);
    finish(2);
    expect(reading()).toBeNull();
    // It had stopped for a confirmation, and now it goes on.
    reader.write('Prima frase. Seconda frase. Terza frase. Quarta e ultima\n\nFatto.', true);
    expect(asked().at(-1)).toBe('Fatto.');
    expect(reading()).toBe('message');
  });

  it('knows how far it had come when it is interrupted', () => {
    const answer = 'Ciao **Anna**, tutto bene. Domani piove! Poi basta';
    const reader = createReader('one');
    reader.write(answer, false);
    expect(asked()).toEqual(['Ciao Anna, tutto bene. Domani piove!']);
    expect(stopSpeaking()).toBe(0);
    expect(SystemSpeech.stop).toHaveBeenCalled();
    expect(stopSpeaking()).toBeNull();
    // Whoever has asked for silence keeps it.
    reader.write(`${answer}. E altro. E`, false);
    expect(reading()).toBeNull();

    const second = createReader('two');
    second.write(answer, true);
    begin(1);
    reach(1, 'Ciao Anna, '.length);
    expect(useSpeech.getState().said).toBe(11);
    expect(stopSpeaking()).toBe(answer.indexOf('tutto'));

    const third = createReader('three');
    third.write(answer, false);
    begin(2);
    finish(2);
    expect(stopSpeaking()).toBe(answer.indexOf('Poi'));
  });

  it('says nothing more once it is silenced, whatever the voice answers', () => {
    // Safari says at once, for every sentence, that it could not finish it.
    jest
      .mocked(SystemSpeech.stop)
      .mockImplementationOnce(() =>
        Promise.resolve(mockAsked.forEach(({ options }) => options.onError?.(new Error('stop')))),
      );
    speak('one', 'Prima.\nSeconda.\nTerza.\nQuarta.');
    begin(0);
    stopSpeaking();
    expect(asked()).toEqual(['Prima.', 'Seconda.']);
    expect(reading()).toBeNull();
  });

  it('adds something to an answer that goes on later', () => {
    const answer = 'Preparo l’impegno';
    const reader = createReader('one');
    reader.write(answer, true);
    reader.add('Mi serve una conferma.');
    expect(asked()).toEqual([answer, 'Mi serve una conferma.']);
    finish(0);
    begin(1);
    // It is not part of the answer.
    expect(stopSpeaking()).toBe(answer.length);

    const second = createReader('two');
    second.add('Mi serve una conferma.');
    expect(asked().at(-1)).toBe('Mi serve una conferma.');
    expect(reading()).toBe('two');
  });

  it('does not add what is not true any more', () => {
    const reader = createReader('one');
    reader.write('Prima.\nSeconda.', true);
    reader.add('Mi serve una conferma.');
    reader.write('Prima.\nSeconda.\nFatto', false);
    reader.write('Prima.\nSeconda.\nFatto.', true);
    [0, 1, 2].forEach(finish);
    expect(asked()).toEqual(['Prima.', 'Seconda.', 'Fatto.']);
    expect(reading()).toBeNull();
  });

  it('guesses the word where the voice does not tell it', () => {
    jest.useFakeTimers();
    try {
      speak('one', 'Una frase abbastanza lunga da seguire con gli occhi', { speed: 1 });
      begin(0);
      jest.advanceTimersByTime(1_000);
      const { said, words } = useSpeech.getState();
      expect(said).toBeGreaterThan(5);
      expect(words.charAt(said - 1)).toBe(' ');
      jest.advanceTimersByTime(60_000);
      expect(useSpeech.getState().said).toBe(words.lastIndexOf(' ') + 1);
      stopSpeaking();
      speak('two', 'Una frase abbastanza lunga da seguire con gli occhi', { speed: 1 });
      begin(1);
      reach(1, 4);
      jest.advanceTimersByTime(5_000);
      expect(useSpeech.getState().said).toBe(4);
    } finally {
      jest.useRealTimers();
    }
  });

  it('goes on with the sentence that has begun, even if nobody said that the one before is over', () => {
    const reader = createReader('one');
    reader.write('Prima frase. Sec', false);
    reader.write('Prima frase. Seconda.\nTerza.\nQuarta.', true);
    begin(0);
    begin(1);
    expect(useSpeech.getState().words).toBe('Seconda.');
    finish(1);
    expect(asked()).toEqual(['Prima frase.', 'Seconda.', 'Terza.', 'Quarta.']);
  });

  it('ends when the system takes the voice away', () => {
    speak('one', 'Prima.\nSeconda.');
    begin(0);
    mockAsked[0]?.options.onStopped?.();
    expect(reading()).toBeNull();
    finish(0);
    expect(asked()).toEqual(['Prima.', 'Seconda.']);
  });

  it('waits for a touch where a voice cannot start without one', () => {
    jest.useFakeTimers();
    try {
      mockReason = 'refused';
      const reader = createReader('one');
      reader.write('Prima frase. Seconda', false);
      jest.advanceTimersByTime(1_000);
      expect(useSpeech.getState()).toMatchObject({ messageId: 'one', refused: true });
      reader.write('Prima frase. Seconda frase.', true);
      expect(asked()).toEqual(['Prima frase.']);
      mockReason = null;
      speakAnyway();
      expect(asked()).toEqual(['Prima frase.', 'Prima frase.', 'Seconda frase.']);
      expect(useSpeech.getState().refused).toBe(false);
      begin(1);
      jest.advanceTimersByTime(1_000);
      expect(useSpeech.getState()).toMatchObject({ refused: false, words: 'Prima frase.' });
    } finally {
      jest.useRealTimers();
    }
  });
});

it('gives up without a word where there is no voice at all', () => {
  jest.useFakeTimers();
  try {
    mockReason = 'mute';
    speak('one', 'Prima frase. Seconda frase.');
    jest.advanceTimersByTime(1_000);
    expect(useSpeech.getState()).toMatchObject({ messageId: null, refused: false });
    expect(useFeedback.getState().toasts).toEqual([]);
  } finally {
    jest.useRealTimers();
  }
});

it('frees a voice that says it is speaking and never begins', () => {
  jest.useFakeTimers();
  try {
    speak('one', 'Prima frase.');
    jest.advanceTimersByTime(20_000);
    expect(reading()).toBeNull();
    expect(SystemSpeech.stop).toHaveBeenCalled();
    speak('two', 'Seconda frase.');
    begin(1);
    jest.advanceTimersByTime(20_000);
    expect(reading()).toBe('two');
  } finally {
    jest.useRealTimers();
  }
});

describe('reading while JARVIS writes', () => {
  const conversationId = 'a3c1f5de-1111-4222-8333-444455556666';
  const live = (change: Partial<LiveRun> | null) =>
    useChat.setState({
      live: change
        ? {
            [conversationId]: {
              phase: 'running',
              runId: 'run-1',
              text: '',
              activities: [],
              pending: null,
              error: null,
              ...change,
            },
          }
        : {},
    });
  const answer = (id: string, content: string, at = Date.now()) =>
    useChat.setState({
      answered: { message: { id, content, conversationId } as never, at },
    });
  let leave: () => void;
  beforeEach(() => {
    useChat.setState({ live: {}, answered: null });
    leave = readAlong(conversationId);
  });
  afterEach(() => leave());

  it('begins before the end, and says every word once', () => {
    live({ phase: 'sending', runId: null });
    live({ text: 'Vado a vedere.\n\nEcco' });
    expect(asked()).toEqual(['Vado a vedere.']);
    live({ text: 'Vado a vedere.\n\nEcco: domani c’è il sole. Port' });
    begin(0);
    finish(0);
    answer('message', 'Vado a vedere.\n\nEcco: domani c’è il sole. Porta gli occhiali.');
    live(null);
    expect(reading()).toBe('message');
    begin(1);
    finish(1);
    expect(asked()).toEqual(['Vado a vedere.', 'Ecco: domani c’è il sole.', 'Porta gli occhiali.']);
    expect(useChat.getState().answered).toBeNull();
  });

  it('says what comes before a confirmation, and what comes after it', () => {
    live({ text: 'Creo l’impegno', phase: 'awaiting_approval' });
    const request = 'Mi serve una sua conferma, signore.';
    expect(asked()).toEqual(['Creo l’impegno', request]);
    finish(0);
    // Once is enough.
    live({ text: 'Creo l’impegno', phase: 'awaiting_approval' });
    finish(1);
    expect(reading()).toBeNull();
    live({ text: 'Creo l’impegno\n\nFatto', phase: 'running' });
    answer('message', 'Creo l’impegno\n\nFatto.');
    expect(asked()).toEqual(['Creo l’impegno', request, 'Fatto.']);
  });

  it('does not begin again what was silenced, but reads the next answer', () => {
    live({ text: 'Prima risposta. Con altro' });
    stopSpeaking();
    live({ text: 'Prima risposta. Con altro ancora. E' });
    answer('message', 'Prima risposta. Con altro ancora. E basta.');
    live(null);
    expect(asked()).toEqual(['Prima risposta.']);
    live({ runId: 'run-2', text: 'Seconda. E' });
    expect(asked().at(-1)).toBe('Seconda.');
  });

  it('reads an answer that arrives all at once, unless it is old', () => {
    answer('old', 'Di prima.', Date.now() - 60_000);
    expect(asked()).toEqual([]);
    answer('new', 'Di adesso.');
    expect(asked()).toEqual(['Di adesso.']);
    leave();
    answer('later', 'Dopo.');
    expect(asked()).toEqual(['Di adesso.']);
  });
});
