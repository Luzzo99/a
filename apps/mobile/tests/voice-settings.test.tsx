import { API, DEFAULT_SETTINGS, type UserSettings } from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type * as Speech from 'expo-speech';
import { Platform } from 'react-native';
import type * as SafeArea from 'react-native-safe-area-context';
import VoiceSettings from '../app/settings/voice';
import { DialogHost } from '@/components/feedback';
import { i18n } from '@/i18n';
import { queryClient } from '@/services/query';
import { speak, stopSpeaking, useSpeech } from '@/services/speech';
import { chooseDeviceVoice, chosenVoice } from '@/services/voice/device-voice';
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
    await fireEvent(await screen.findByLabelText('Dammi del Lei'), 'valueChange', true);
    await waitFor(() => expect(settings.personality.formal).toBe(true));
    expect(screen.getByRole('radio', { name: /^Amichevole/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /^Professionale/ })).not.toBeChecked();

    await press(/^Come ti chiama/);
    await fireEvent.changeText(await screen.findByLabelText('Nome o titolo'), '  Capitano ');
    await press('Salva');
    await waitFor(() => expect(settings.personality.address).toBe('Capitano'));
    await press(/^Come ti chiama.*Capitano/);
    // An empty name goes back to the one of the account.
    await fireEvent.changeText(await screen.findByLabelText('Nome o titolo'), '');
    await press('Salva');
    await waitFor(() => expect(settings.personality.address).toBe(''));
    expect(settings.personality).toEqual({ style: 'friendly', formal: true, address: '' });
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
    await waitFor(() => expect(chosenVoice('it-IT')).toBe('emma'));
    await press('Ascolta Emma (migliorata)');
    expect(speak).toHaveBeenCalledWith('voice-device', expect.stringContaining('JARVIS'), {
      serverVoice: false,
    });
    await fireEvent.press(await screen.findByRole('button', { name: /^Voce del dispositivo/ }));
    await pick(/^Automatica/);
    await waitFor(() => expect(chosenVoice('it-IT')).toBeUndefined());
    // Where better ones are found, only on the phones where it is true.
    expect(screen.queryAllByText(/Lettura e voce/)).toHaveLength(Platform.OS === 'ios' ? 1 : 0);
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
    await waitFor(() => expect(screen.queryByText('Voce del dispositivo')).toBeNull());
    await pick('Cedar');
    await waitFor(() => expect(settings.voice.voice).toBe('cedar'));
    await press('Ascolta Cedar');
    expect(speak).toHaveBeenCalledWith('voice-cedar', expect.any(String), {
      serverVoice: true,
      voice: 'cedar',
    });
    await act(() => useSpeech.setState({ messageId: 'voice-cedar' }));
    await press('Ascolta Cedar');
    expect(stopSpeaking).toHaveBeenCalled();
    await act(() => useSpeech.setState({ messageId: null }));
  });
});
