import { AppError } from '@jarvis/shared';
import { API } from '@jarvis/types';
import * as SystemSpeech from 'expo-speech';
import { i18n } from '@/i18n';
import { speak, stopSpeaking, useSpeech } from '@/services/speech';
import { useFeedback } from '@/stores/feedback';
import { players } from './fakes/audio';
import { signIn } from './support';

jest.mock('expo-speech', () => ({ speak: jest.fn(), stop: jest.fn() }));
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

const withServer = { serverVoice: true, speed: 1 };
const reading = () => useSpeech.getState().messageId;
beforeAll(async () => {
  await i18n.changeLanguage('it');
  await signIn();
});
beforeEach(() => {
  stopSpeaking();
  players.length = 0;
  server.reset();
  server.on(API.speak);
  useFeedback.setState({ toasts: [] });
});

describe('reading an answer aloud', () => {
  it('uses the voice of the server and leaves no file behind', async () => {
    await speak('one', '**Buongiorno**', { ...withServer, voice: 'verse' });
    expect(server.received(API.speak)[0]?.body).toEqual({ text: 'Buongiorno', voice: 'verse' });
    expect(players).toMatchObject([{ playing: true }]);
    expect(reading()).toBe('one');
    expect(mockFiles.size).toBe(1);
    players[0]?.finish();
    expect(reading()).toBeNull();
    expect(mockFiles.size).toBe(0);
  });

  it('says it when the phone cannot play the voice', async () => {
    await speak('one', 'Buongiorno', withServer);
    players[0]?.finish('Formato non riconosciuto');
    expect(reading()).toBeNull();
    expect(mockFiles.size).toBe(0);
    expect(useFeedback.getState().toasts[0]?.text).toBe(
      'Non riesco a leggere questa risposta ad alta voce',
    );
  });

  it('reads one message at a time', async () => {
    await speak('one', 'Uno', withServer);
    await speak('two', 'Due', withServer);
    expect(players).toMatchObject([
      { removed: true, playing: false },
      { removed: false, playing: true },
    ]);
    expect(reading()).toBe('two');
  });

  it('stays silent when it is stopped before the voice arrives', async () => {
    const starting = speak('one', 'Uno', withServer);
    stopSpeaking();
    await starting;
    expect(players).toEqual([]);
  });

  it('uses the voice of the phone when the server has none', async () => {
    await speak('one', 'Buongiorno', { serverVoice: false, speed: 1.2 });
    expect(server.requests).toEqual([]);
    expect(SystemSpeech.speak).toHaveBeenCalledWith(
      'Buongiorno',
      expect.objectContaining({ rate: 1.2 }),
    );
  });

  it('does nothing for an answer without words, and explains a failure', async () => {
    await speak('one', '```js\nlet a;\n```', withServer);
    expect(server.requests).toEqual([]);
    server.on(API.speak, () => {
      throw new AppError('quota_exceeded', 'Hai finito i minuti di oggi');
    });
    await speak('two', 'Due', withServer);
    expect(reading()).toBeNull();
    expect(useFeedback.getState().toasts[0]?.text).toBe('Hai finito i minuti di oggi');
  });
});
