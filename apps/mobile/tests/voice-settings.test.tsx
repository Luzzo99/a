import { API, DEFAULT_SETTINGS, type OwnModel, type UserSettings } from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type * as Speech from 'expo-speech';
import { Platform } from 'react-native';
import type * as SafeArea from 'react-native-safe-area-context';
import VoiceSettings from '../app/settings/voice';
import { DialogHost } from '@/components/feedback';
import { i18n } from '@/i18n';
import { queryClient } from '@/services/query';
import { knowsSettings } from '@/services/settings';
import { speak, stopSpeaking, useSpeech } from '@/services/speech';
import {
  chooseDeviceVoice,
  loadDeviceVoice,
  useDeviceVoice,
  voiceOf,
} from '@/services/voice/device-voice';
import { newSpeaker } from '@/services/voice/floor';
import { onOwnModelChanged } from '@/services/voice/own-models';
import { useFeedback } from '@/stores/feedback';
import { capabilities, signIn } from './support';

jest.mock('expo-router', () => ({
  useRouter: () => ({ back: jest.fn(), canGoBack: () => true }),
  useFocusEffect: () => undefined,
}));
jest.mock('@/services/speech', () => ({
  ...jest.requireActual<object>('@/services/speech'),
  speak: jest.fn(),
  stopSpeaking: jest.fn(),
}));
jest.mock('@/services/voice/platform', () => ({ allowMicrophone: jest.fn(), hasMouse: false }));
/** Some browsers have no voice at all. */
let mockHasVoice = true;
jest.mock('@/services/sound', () => ({
  ...jest.requireActual<object>('@/services/sound'),
  hasVoice: () => mockHasVoice,
}));
const mockVoices: Partial<Speech.Voice>[] = [];
jest.mock('expo-speech', () => ({ getAvailableVoicesAsync: async () => mockVoices }));

const { SafeAreaProvider } = jest.requireActual<typeof SafeArea>('react-native-safe-area-context');
let settings: UserSettings;
const show = () =>
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 47, bottom: 34, left: 0, right: 0 },
      }}
    >
      <QueryClientProvider client={queryClient}>
        <VoiceSettings />
        <DialogHost />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
const press = async (name: string | RegExp) =>
  fireEvent.press(await screen.findByRole('button', { name }));
const pick = async (name: string | RegExp) =>
  fireEvent.press(await screen.findByRole('radio', { name }));
/** `toBeChecked` does not know the switch of Android, where its value has another name. */
const isOn = (name: string): unknown => {
  const { value, on } = screen.getByLabelText(name).props as { value?: unknown; on?: unknown };
  return value ?? on;
};

beforeEach(async () => {
  await i18n.changeLanguage('it');
  mockHasVoice = true;
  queryClient.clear();
  await signIn('voice-settings', 600);
  settings = DEFAULT_SETTINGS;
  mockVoices.splice(
    0,
    mockVoices.length,
    { identifier: 'alice', name: 'Alice', language: 'it-IT' },
    { identifier: 'emma', name: 'Emma (migliorata)', language: 'it-IT' },
    { identifier: 'samantha', name: 'Samantha', language: 'en-US' },
  );
  await chooseDeviceVoice('it-IT', null);
  useDeviceVoice.setState({ suited: {} });
  server.reset();
  server
    .on(API.getCapabilities, capabilities)
    .on(API.getSettings, () => settings)
    .on(API.updateSettings, ({ body }) => (settings = { ...settings, ...(body as UserSettings) }));
});
afterAll(() => queryClient.clear());

describe('the voice and the personality', () => {
  it('chooses how JARVIS talks and what he calls the user', async () => {
    await show();
    expect(await screen.findByRole('radio', { name: /^Professionale/ })).toBeChecked();
    await pick(/^Amichevole/);
    await waitFor(() => expect(settings.personality.style).toBe('friendly'));
    await fireEvent(await screen.findByLabelText('Dammi del Lei'), 'valueChange', false);
    await waitFor(() => expect(settings.personality.formal).toBe(false));
    expect(screen.getByRole('radio', { name: /^Amichevole/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /^Professionale/ })).not.toBeChecked();

    await press(/^Come ti chiama.*Signore/);
    expect((await screen.findByLabelText('Nome o titolo')).props.value).toBe('signore');
    await fireEvent.changeText(await screen.findByLabelText('Nome o titolo'), '  Capitano ');
    await press('Salva');
    await waitFor(() => expect(settings.personality.address).toBe('Capitano'));
    await press(/^Come ti chiama.*Capitano/);
    // An empty name goes back to the one of the account.
    await fireEvent.changeText(await screen.findByLabelText('Nome o titolo'), '');
    await press('Salva');
    await waitFor(() => expect(settings.personality.address).toBe(''));
    expect(settings.personality).toEqual({ style: 'friendly', formal: false, address: '' });
  });

  it('can read the answers and keep the notices in writing, or be silent in both', async () => {
    await show();
    const [answers, notices] = ['Leggi le risposte ad alta voce', 'Annuncia promemoria e avvisi'];
    const turn = async (name: string, on: boolean) =>
      fireEvent(await screen.findByLabelText(name), 'valueChange', on);
    await waitFor(() => expect(isOn(notices)).toBe(true));
    await turn(notices, false);
    await waitFor(() => expect(settings.voice.speakNotices).toBe(false));
    expect(isOn(answers)).toBe(true);
    await turn(notices, true);
    await waitFor(() => expect(settings.voice.speakNotices).toBe(true));
    await turn(answers, false);
    await waitFor(() => expect(settings.voice.speakReplies).toBe(false));
    // Who wants no answers aloud is not surprised by a voice either. The choice is kept for later.
    await waitFor(() => expect(isOn(notices)).toBe(false));
    expect(screen.getByLabelText(notices)).toBeDisabled();
    expect(settings.voice.speakNotices).toBe(true);
  });

  it('does not offer the Lei to who speaks a language without it', async () => {
    await i18n.changeLanguage('en');
    await show();
    await screen.findByRole('radio', { name: /^Professional/ });
    expect(screen.queryByLabelText('Dammi del Lei')).toBeNull();
    expect(screen.queryByRole('switch', { name: /formal/i })).toBeNull();
  });

  it('chooses one of the voices of the device, and lets it be heard', async () => {
    await show();
    await press(/^Voce del dispositivo/);
    expect(await screen.findByRole('radio', { name: /^Automatica/ })).toBeChecked();
    // Those that sound better come first.
    expect(screen.getAllByText(/^(Alice|Emma|Samantha)/)).toMatchObject(
      ['Emma (migliorata)', 'Alice'].map((children) => ({ props: { children } })),
    );
    await pick(/^Emma/);
    await waitFor(() => expect(voiceOf('it-IT')).toBe('emma'));
    await press('Ascolta Emma (migliorata)');
    expect(speak).toHaveBeenCalledWith(
      'voice-device',
      'Sono JARVIS, signore. Questa è la mia voce.',
      { voice: null },
    );
    await fireEvent.press(await screen.findByRole('button', { name: /^Voce del dispositivo/ }));
    await pick(/^Automatica/);
    await waitFor(() => expect(voiceOf('it-IT')).toBeUndefined());
    // Where better ones are found, only on the phones where it is true.
    expect(screen.queryAllByText(/Lettura e voce/)).toHaveLength(Platform.OS === 'ios' ? 1 : 0);
  });

  it('has the voice of a man, where the device has one that sounds well', async () => {
    mockVoices.push(
      { identifier: 'rocko', name: 'Rocko', language: 'it-IT' },
      { identifier: 'luca-compact', name: 'Luca', language: 'it-IT' },
      { identifier: 'luca', name: 'Luca (migliorata)', language: 'it-IT' },
      { identifier: 'daniel', name: 'Daniel', language: 'en-GB' },
    );
    await loadDeviceVoice();
    expect(voiceOf('it-IT')).toBe('luca');
    expect(voiceOf('en-US')).toBe('daniel');
    await show();
    await press(/^Voce del dispositivo.*Automatica/);
    expect(await screen.findByRole('radio', { name: /^Automatica.*Luca/ })).toBeChecked();
    await pick(/^Alice/);
    await waitFor(() => expect(voiceOf('it-IT')).toBe('alice'));
    // One that has been removed from the device, or that would send the words elsewhere, is not used.
    mockVoices.splice(0, mockVoices.length, {
      identifier: 'online',
      name: 'Diego online',
      language: 'it-IT',
      localService: false,
    } as Partial<Speech.Voice>);
    await loadDeviceVoice();
    expect(voiceOf('it-IT')).toBeUndefined();
  });

  it('says so when the device has no voice for this language', async () => {
    mockVoices.length = 0;
    await show();
    expect(await screen.findByText(/^Questo dispositivo non elenca le sue voci/)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Voce del dispositivo/ })).toBeNull();
  });

  it('says that a browser has no voice, and offers nothing that would need one', async () => {
    mockHasVoice = false;
    await show();
    expect(await screen.findByText(/^Questo browser non ha una voce/)).toBeOnTheScreen();
    expect(screen.getByRole('radio', { name: /^Professionale/ })).toBeOnTheScreen();
    for (const text of ['Voce del dispositivo', 'Leggi le risposte ad alta voce', 'Velocità']) {
      expect(screen.queryByText(text)).toBeNull();
    }
    // The one of the server is heard in any browser.
    server.on(API.getCapabilities, { ...capabilities, speech: true });
    await act(() => queryClient.invalidateQueries());
    expect(await screen.findByText('Leggi le risposte ad alta voce')).toBeOnTheScreen();
    expect(screen.queryByText(/^Questo browser non ha una voce/)).toBeNull();
  });

  it('chooses among the voices of the server where there are', async () => {
    server.on(API.getCapabilities, { ...capabilities, speech: true });
    await show();
    expect(await screen.findByRole('radio', { name: 'Cedar' })).toBeChecked();
    // The one of the device is one of them, and it has others in its turn.
    expect(screen.queryByText('Quale voce del dispositivo')).toBeNull();
    await pick('Marin');
    await waitFor(() => expect(settings.voice.voice).toBe('marin'));
    await press('Ascolta Marin');
    expect(speak).toHaveBeenCalledWith('voice-marin', expect.any(String), { voice: 'marin' });
    await act(() => useSpeech.setState({ messageId: 'voice-marin' }));
    await press('Ascolta Marin');
    expect(stopSpeaking).toHaveBeenCalled();
    await act(() => useSpeech.setState({ messageId: null }));
    await pick('Voce del dispositivo');
    await waitFor(() => expect(settings.voice.voice).toBe('device'));
    await press(/^Quale voce del dispositivo.*Automatica/);
    await pick(/^Alice/);
    await waitFor(() => expect(voiceOf('it-IT')).toBe('alice'));
  });
});

describe('private listening', () => {
  let ears: OwnModel;
  const SIZE = 488_000_000;
  const become = async (change: Partial<OwnModel>) => {
    ears = { ...ears, ...change };
    await act(() => onOwnModelChanged('ears'));
  };
  const toasts = () => useFeedback.getState().toasts.map(({ text }) => text);
  beforeEach(() => {
    useFeedback.setState({ toasts: [] });
    ears = { state: 'absent', received: 0, size: SIZE, problem: null };
    server
      .on(API.getCapabilities, () => ({
        ...capabilities,
        ears: ears.state === 'ready' ? ('ready' as const) : ('absent' as const),
      }))
      .on(API.getOwnModel, () => ears)
      .on(API.fetchOwnModel, () => (ears = { ...ears, state: 'arriving', problem: null }))
      .on(API.removeOwnModel, () => (ears = { ...ears, state: 'absent', received: 0 }))
      .on(API.listSuggestions, { items: [] });
    jest.mocked(speak).mockClear();
  });

  it('is downloaded once, and says where the voice goes from then on', async () => {
    await show();
    expect(await screen.findByText(/^Ciò che dici diventa testo nel computer/)).toBeOnTheScreen();
    expect(screen.getByText(/1,2 GB di disco per prepararlo, poi .* 0,7/)).toBeOnTheScreen();
    await press('Scarica (488 MB)');
    expect(server.received(API.fetchOwnModel)).toMatchObject([{ params: { model: 'ears' } }]);
    expect(await screen.findByText('Scarico l’ascolto privato: 0 di 488 MB')).toBeOnTheScreen();
    await become({ received: SIZE });
    expect(await screen.findByText('Preparo l’ascolto privato…')).toBeOnTheScreen();
    await become({ state: 'ready' });
    expect(toasts()).toEqual(['Da adesso la ascolto con le mie orecchie, signore.']);
    expect(speak).not.toHaveBeenCalled();
    // It is still said, together with who made it.
    expect(await screen.findByText(/^Ciò che dici diventa testo nel computer/)).toBeOnTheScreen();
    await press(/^Licenza dell’ascolto privato/);
    expect(await screen.findByText(/huggingface\.co\/nvidia/)).toBeOnTheScreen();
    await press('Annulla');
    expect(settings).toEqual(DEFAULT_SETTINGS);

    await press('Elimina l’ascolto privato');
    await press('Elimina');
    await waitFor(() => expect(ears.state).toBe('absent'));
    expect(await screen.findByRole('button', { name: 'Scarica (488 MB)' })).toBeOnTheScreen();
  });

  it('leaves out who would listen without it', async () => {
    ears = { ...ears, state: 'ready', received: SIZE };
    await show();
    await screen.findByText(/^Ciò che dici diventa testo nel computer/);
    expect(screen.queryByText(/riconoscimento vocale di questo browser/)).toBeNull();
  });

  it('does not speak for the calls, which are of somebody else', async () => {
    ears = { ...ears, state: 'ready', received: SIZE };
    server.on(API.getCapabilities, { ...capabilities, voiceRealtime: true, ears: 'ready' });
    await show();
    expect(await screen.findByText(/non va a nessun servizio.*va a OpenAI\.$/)).toBeOnTheScreen();
  });

  it('is not offered where nobody can have it', async () => {
    server.on(API.getCapabilities, { ...capabilities, ears: null });
    await show();
    await screen.findByText('Leggi le risposte ad alta voce');
    expect(screen.queryByText('Ascolto privato')).toBeNull();
    expect(server.received(API.getOwnModel)).toEqual([]);
  });
});

describe('the natural voices', () => {
  let voice: OwnModel;
  const SIZE = 148_000_000;
  /** What the server says, and what it tells to the devices. */
  const become = async (change: Partial<OwnModel>) => {
    voice = { ...voice, ...change };
    await act(() => onOwnModelChanged('voice'));
  };
  beforeEach(() => {
    voice = { state: 'absent', received: 0, size: SIZE, problem: null };
    server
      .on(API.getCapabilities, () => ({
        ...capabilities,
        naturalVoice: voice.state === 'ready' ? ('ready' as const) : ('absent' as const),
      }))
      .on(API.getOwnModel, () => voice)
      .on(API.fetchOwnModel, () => (voice = { ...voice, state: 'arriving', problem: null }))
      .on(API.removeOwnModel, () => (voice = { ...voice, state: 'absent', received: 0 }))
      .on(API.listSuggestions, { items: [] });
    jest.mocked(speak).mockClear();
  });

  it('are downloaded once, and then JARVIS speaks with them', async () => {
    jest.useFakeTimers({ advanceTimers: true });
    try {
      settings = { ...settings, voice: { ...settings.voice, voice: 'device' } };
      await show();
      expect(
        await screen.findByRole('button', { name: /^Voce del dispositivo/ }),
      ).toBeOnTheScreen();
      expect(screen.queryByRole('radio', { name: /^Voce 1/ })).toBeNull();
      await press('Scarica (148 MB)');
      expect(await screen.findByText('Scarico le voci: 0 di 148 MB')).toBeOnTheScreen();
      // Who asks for them does not want the voice of the device any more.
      await waitFor(() => expect(settings.voice.voice).toBe('jarvis'));
      voice = { ...voice, received: 74_000_000 };
      await act(() => jest.advanceTimersByTimeAsync(1_100));
      expect(await screen.findByText('Scarico le voci: 74 di 148 MB')).toBeOnTheScreen();
      expect(screen.getByRole('progressbar').props['aria-valuenow']).toBe(50);
      voice = { ...voice, received: SIZE };
      await act(() => jest.advanceTimersByTimeAsync(1_100));
      expect(await screen.findByText('Preparo le voci…')).toBeOnTheScreen();

      await become({ state: 'ready' });
      expect(speak).toHaveBeenCalledWith('voice-new', 'Ecco la mia nuova voce, signore.', {
        kind: 'remark',
      });
      expect(await screen.findByRole('radio', { name: /^JARVIS.*Profonda/ })).toBeChecked();
      expect(screen.getAllByRole('radio')[0]).toBeChecked();
      expect(screen.getByRole('radio', { name: /^Voce 3.*autorevole/ })).not.toBeChecked();
      expect(screen.getAllByRole('radio', { name: /^Voce \d/ })).toHaveLength(10);
      expect(screen.queryByText('Voci naturali')).toBeNull();
      await pick(/^Voce 2/);
      await waitFor(() => expect(settings.voice.voice).toBe('m2'));
      await press('Ascolta JARVIS al naturale');
      expect(speak).toHaveBeenLastCalledWith('voice-jarvis_plain', expect.any(String), {
        voice: 'jarvis_plain',
      });
      await press('Ascolta Voce 5');
      expect(speak).toHaveBeenLastCalledWith('voice-m5', expect.any(String), { voice: 'm5' });
      expect(screen.getByRole('radio', { name: 'Voce del dispositivo' })).not.toBeChecked();
    } finally {
      jest.useRealTimers();
    }
  });

  it('can be given up while they arrive, and deleted when they are here', async () => {
    await show();
    await press('Scarica (148 MB)');
    await press('Annulla');
    expect(await screen.findByRole('button', { name: 'Scarica (148 MB)' })).toBeOnTheScreen();
    await become({ state: 'ready', received: SIZE });
    // Another device had asked for them.
    expect(speak).not.toHaveBeenCalled();
    await press(/^Licenza delle voci naturali/);
    expect(await screen.findByText(/huggingface\.co.*LICENSE/)).toBeOnTheScreen();
    await press('Annulla');
    await press('Elimina le voci naturali');
    expect(await screen.findByText(/^Liberi 148 MB/)).toBeOnTheScreen();
    await press('Elimina');
    await waitFor(() => expect(voice.state).toBe('absent'));
    await become({});
    expect(await screen.findByRole('button', { name: 'Scarica (148 MB)' })).toBeOnTheScreen();
    expect(screen.queryByRole('radio', { name: /^Voce 1/ })).toBeNull();
  });

  it('say why they did not come, and can be asked for again', async () => {
    const view = await show();
    await press('Scarica (148 MB)');
    await screen.findByText(/^Scarico le voci/);
    await become({ state: 'absent', problem: 'Manca lo spazio.' });
    expect(await screen.findByText('Manca lo spazio.')).toBeOnTheScreen();
    // Who sees it here is not told twice.
    expect(useFeedback.getState().toasts).toEqual([]);
    await press('Riprova');
    await screen.findByText(/^Scarico le voci/);
    await view.unmount();
    await become({ state: 'absent', problem: 'Non c’è rete.' });
    expect(useFeedback.getState().toasts).toMatchObject([{ text: 'Non c’è rete.' }]);
    useFeedback.setState({ toasts: [] });
  });

  it('stay silent for who reads the answers by themselves, or is talking', async () => {
    const toasts = () => useFeedback.getState().toasts.map(({ text }) => text);
    const arrive = async () => {
      useFeedback.setState({ toasts: [] });
      await press('Scarica (148 MB)');
      await screen.findByText(/^Scarico le voci/);
      await become({ state: 'ready', received: SIZE });
      expect(await screen.findByRole('radio', { name: /^JARVIS.*Profonda/ })).toBeChecked();
      expect(speak).not.toHaveBeenCalled();
      expect(toasts()).toEqual(['Ecco la mia nuova voce, signore.']);
    };
    settings = { ...settings, voice: { ...settings.voice, speakReplies: false } };
    const { unmount } = await show();
    await waitFor(() => expect(knowsSettings()).toBe(true));
    await arrive();
    await unmount();

    settings = DEFAULT_SETTINGS;
    voice = { ...voice, state: 'absent', received: 0 };
    queryClient.clear();
    await show();
    await waitFor(() => expect(knowsSettings()).toBe(true));
    const isTalking = newSpeaker();
    isTalking(true);
    await arrive();
    isTalking(false);
    useFeedback.setState({ toasts: [] });
  });

  it('are told from those of OpenAI', async () => {
    server.on(API.getCapabilities, { ...capabilities, speech: true, naturalVoice: 'ready' });
    voice = { ...voice, state: 'ready', received: SIZE, problem: 'Si è fermata.' };
    await show();
    // His own comes before theirs, until somebody wants another.
    expect(await screen.findByRole('radio', { name: /^JARVIS.*Profonda/ })).toBeChecked();
    await pick(/^Cedar.*OpenAI/);
    await waitFor(() =>
      expect(screen.getByRole('radio', { name: /^Cedar.*OpenAI/ })).toBeChecked(),
    );
    expect(screen.getAllByRole('radio', { name: /^Voce \d/ })).toHaveLength(10);
    expect(await screen.findByText('Si è fermata.')).toBeOnTheScreen();
  });
});
