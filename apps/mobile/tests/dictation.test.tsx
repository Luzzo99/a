import { API } from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Composer } from '@/components/composer';
import { ToastHost } from '@/components/feedback';
import { useDraft } from '@/hooks/use-draft';
import { i18n } from '@/i18n';
import { readCapabilities } from '@/services/capabilities';
import { queryClient } from '@/services/query';
import { api } from '@/services/session';
import { expectAnswer, stopSpeaking } from '@/services/speech';
import type { EarsListener } from '@/services/voice/ears';
import { isFloorFree } from '@/services/voice/floor';
import { useFeedback } from '@/stores/feedback';
import { recorder } from './fakes/audio';
import { capabilities, signIn } from './support';

/** Dictating a message where the browser has ears, and the server has none. */

let mockIsHere = true;
jest.mock('expo-router', () => ({
  useRouter: () => ({}),
  router: {},
  useIsFocused: () => mockIsHere,
}));
jest.mock('@/services/speech', () => ({ stopSpeaking: jest.fn(), expectAnswer: jest.fn() }));
let mockPermission: Promise<boolean> = Promise.resolve(true);
jest.mock('@/services/voice/platform', () => ({ allowMicrophone: () => mockPermission }));
jest.mock('@/services/files', () => ({ formWithFile: async () => new FormData() }));
const mockEars: {
  language: string;
  listener: EarsListener;
  isOpen: boolean;
  finish: jest.Mock;
}[] = [];
let mockCanHear = true;
let mockOwnEars = false;
jest.mock('@/services/voice/ears', () => ({
  useCanHear: () => mockCanHear,
  useOwnEars: () => mockOwnEars,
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

const onSend = jest.fn();
function Writing() {
  const draft = useDraft();
  return (
    <Composer
      placeholder="Scrivi"
      draft={draft}
      onSend={(message) => {
        onSend(message);
        draft.clear();
      }}
    />
  );
}
const page = () => (
  <SafeAreaProvider
    initialMetrics={{
      frame: { x: 0, y: 0, width: 390, height: 844 },
      insets: { top: 47, bottom: 34, left: 0, right: 0 },
    }}
  >
    <QueryClientProvider client={queryClient}>
      <Writing />
      <ToastHost />
    </QueryClientProvider>
  </SafeAreaProvider>
);
const show = () => render(page());
const field = () => screen.getByLabelText('Scrivi');
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const ears = () => mockEars.at(-1) as (typeof mockEars)[number];
const hear = (words: string, settled = false) => act(() => ears().listener.onWords(words, settled));
const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));

beforeEach(async () => {
  await i18n.changeLanguage('it');
  await signIn();
  mockEars.length = 0;
  mockCanHear = true;
  mockOwnEars = false;
  mockIsHere = true;
  mockPermission = Promise.resolve(true);
  jest.clearAllMocks();
  useFeedback.setState({ toasts: [], dialog: null });
  queryClient.clear();
  server.on(API.getCapabilities, { ...capabilities, speech: false });
  await readCapabilities();
  jest.useFakeTimers();
});
afterEach(() => jest.useRealTimers());

it('writes the words while they are said, and sends them', async () => {
  await show();
  await press('Detta un messaggio');
  expect(stopSpeaking).toHaveBeenCalled();
  expect(ears().language).toBe('it-IT');
  expect(field().props.placeholder).toBe('La ascolto');
  await hear('che');
  await hear('Che tempo');
  await hear('che tempo fa');
  expect(field().props.value).toBe('che tempo fa');
  // It can be stopped, and taken up again: what follows is added.
  await press('Ferma la dettatura');
  expect(ears().isOpen).toBe(false);
  expect(screen.queryByRole('button', { name: 'Detta un messaggio' })).toBeNull();
  expect(field().props.value).toBe('che tempo fa');
  await press('Invia');
  expect(onSend).toHaveBeenLastCalledWith({ content: 'che tempo fa', attachments: [] });
  expect(field().props.value).toBe('');

  await press('Detta un messaggio');
  await hear('e domani');
  await press('Invia');
  expect(ears().isOpen).toBe(false);
  expect(onSend).toHaveBeenLastCalledWith({ content: 'e domani', attachments: [] });
  expect(field().props.value).toBe('');
});

it('with the ears of JARVIS waits for the last words, also where a service could write them', async () => {
  mockOwnEars = true;
  server.on(API.getCapabilities, { ...capabilities, speech: true, ears: 'ready' });
  queryClient.clear();
  await readCapabilities();
  await show();
  await press('Detta un messaggio');
  await hear('compra il');
  ears().finish.mockReturnValue(true);
  await press('Ferma la dettatura');
  // They are being understood.
  expect(ears().isOpen).toBe(true);
  expect(field().props.value).toBe('compra il');
  // A slow computer understands one part at a time.
  await hear('Compra il latte');
  expect(ears().isOpen).toBe(true);
  await hear('Compra il latte e il pane.', true);
  expect(ears().isOpen).toBe(false);
  expect(field().props.value).toBe('Compra il latte e il pane.');
  await press('Invia');
  expect(onSend).toHaveBeenLastCalledWith({
    content: 'Compra il latte e il pane.',
    attachments: [],
  });

  // A noise that goes on does not keep them open for ever.
  await press('Detta un messaggio');
  await hear('ciao');
  for (let count = 0; count < 3; count += 1) {
    await wait(10_000);
    await hear('ciao');
  }
  expect(ears().isOpen).toBe(false);
});

it('sends what was said last too', async () => {
  await show();
  await press('Detta un messaggio');
  await hear('compra il latte');
  ears().finish.mockReturnValue(true);
  await press('Invia');
  // The microphone is not needed any more, but the last words are still to come.
  expect(ears().finish.mock.calls).toEqual([[true]]);
  expect(expectAnswer).toHaveBeenCalledTimes(1);
  await press('Invia');
  await hear('Compra il latte e');
  expect(onSend).not.toHaveBeenCalled();
  await hear('Compra il latte e il pane.', true);
  expect(onSend.mock.calls).toEqual([[{ content: 'Compra il latte e il pane.', attachments: [] }]]);
  expect(field().props.value).toBe('');
  expect(ears().isOpen).toBe(false);

  // What cannot be understood is told, and the rest waits to be read again.
  await press('Detta un messaggio');
  await hear('compra il latte');
  ears().finish.mockReturnValue(true);
  await press('Invia');
  await act(() => ears().listener.onClose('unreachable'));
  expect(useFeedback.getState().toasts).toHaveLength(1);
  expect(field().props.value).toBe('compra il latte');

  // Who goes on by hand has changed their mind.
  await fireEvent.changeText(field(), '');
  await press('Detta un messaggio');
  await hear('compra il latte');
  ears().finish.mockReturnValue(true);
  await press('Invia');
  await fireEvent.changeText(field(), 'compra il latte fresco');
  expect(ears().isOpen).toBe(false);
  expect(onSend).toHaveBeenCalledTimes(1);
});

it('gives the microphone back when another page is opened, and writes what was said', async () => {
  const { rerender } = await show();
  await press('Detta un messaggio');
  await hear('compra il');
  ears().finish.mockReturnValue(true);
  mockIsHere = false;
  await rerender(page());
  expect(ears().finish.mock.calls).toEqual([[true]]);
  await hear('Compra il latte.', true);
  expect(ears().isOpen).toBe(false);
  expect(field().props.value).toBe('Compra il latte.');
  expect(onSend).not.toHaveBeenCalled();
});

it('does the same where a service writes what was recorded', async () => {
  server.on(API.getCapabilities, { ...capabilities, speech: true });
  queryClient.clear();
  await readCapabilities();
  let says: (text: string) => void = () => undefined;
  const upload = jest.spyOn(api, 'upload').mockImplementation(
    () =>
      new Promise((resolve) => {
        says = (text) => resolve({ text } as never);
      }),
  );
  const { rerender } = await show();
  await press('Detta un messaggio');
  expect(recorder.isRecording).toBe(true);
  mockIsHere = false;
  await rerender(page());
  expect(recorder.isRecording).toBe(false);
  await act(() => says('Compra il latte'));
  expect(field().props.value).toBe('Compra il latte');

  mockIsHere = true;
  await rerender(page());
  await fireEvent.changeText(field(), '');
  await press('Detta un messaggio');
  await fireEvent.changeText(field(), 'Ricordami:');
  expect(recorder.isRecording).toBe(true);
  await press('Invia');
  expect(recorder.isRecording).toBe(false);
  expect(onSend).not.toHaveBeenCalled();
  await act(() => says('compra il pane'));
  expect(onSend.mock.calls).toEqual([[{ content: 'Ricordami: compra il pane', attachments: [] }]]);
  expect(upload).toHaveBeenCalledTimes(2);
  upload.mockRestore();
});

it('waits for who speaks for a long time, and never leaves what is still to be understood', async () => {
  await show();
  await press('Detta un messaggio');
  const onVoice = (isSpeaking: boolean) => act(() => ears().listener.onVoice?.(isSpeaking));
  await wait(20_000);
  await onVoice(true);
  await wait(60_000);
  expect(ears().isOpen).toBe(true);
  await hear('compra il latte');
  ears().finish.mockReturnValue(true);
  await wait(75_000);
  // It is taken for the end, and the last words are waited for.
  expect(ears().finish).toHaveBeenCalledTimes(1);
  expect(ears().isOpen).toBe(true);
  await wait(75_000);
  await hear('compra il latte e il pane', true);
  expect(ears().isOpen).toBe(false);
  expect(field().props.value).toBe('compra il latte e il pane');

  // Who has stopped speaking is waited for as before.
  await fireEvent.changeText(field(), '');
  await press('Detta un messaggio');
  await onVoice(true);
  await wait(20_000);
  await onVoice(false);
  await wait(29_000);
  expect(ears().isOpen).toBe(true);
  await wait(1_000);
  expect(ears().isOpen).toBe(false);
});

it('has the floor with the keyboard too, from the touch to the last word', async () => {
  mockCanHear = false;
  await show();
  await fireEvent(field(), 'pressIn');
  expect(stopSpeaking).toHaveBeenCalledTimes(1);
  await wait(3_500);
  expect(isFloorFree()).toBe(false);
  await fireEvent.changeText(field(), 'chiama il medico');
  await wait(3_500);
  expect(isFloorFree()).toBe(false);
  await press('Invia');
  expect(isFloorFree()).toBe(true);
});

it('has the floor also while the microphone of a recording opens', async () => {
  server
    .on(API.getCapabilities, { ...capabilities, speech: true })
    .on(API.transcribe, { text: 'Compra il latte' });
  queryClient.clear();
  await readCapabilities();
  let allow: (isAllowed: boolean) => void = () => undefined;
  mockPermission = new Promise((resolve) => (allow = resolve));
  await show();
  await press('Detta un messaggio');
  // Somebody is looking for the button that allows it.
  await wait(20_000);
  expect(isFloorFree()).toBe(false);
  // The answer to what was asked before may have begun to be read.
  jest.mocked(stopSpeaking).mockClear();
  await act(async () => allow(true));
  await wait(100);
  expect(recorder.isRecording).toBe(true);
  expect(stopSpeaking).toHaveBeenCalledTimes(1);
  expect(isFloorFree()).toBe(false);
  await press('Ferma la dettatura');
  await wait(100);
  expect(field().props.value).toBe('Compra il latte');
  await wait(4_000);
  expect(isFloorFree()).toBe(true);

  mockPermission = Promise.resolve(false);
  await fireEvent.changeText(field(), '');
  await press('Detta un messaggio');
  await wait(100);
  expect(recorder.isRecording).toBe(false);
  expect(isFloorFree()).toBe(true);
});

it('leaves the field to who goes on by hand', async () => {
  await show();
  await press('Detta un messaggio');
  await hear('compra il latte');
  await fireEvent.changeText(field(), 'compra il latte fresco');
  expect(ears().isOpen).toBe(false);
  expect(field().props.value).toBe('compra il latte fresco');
});

it('ends after a long silence, and when the page is left', async () => {
  const change = jest.spyOn(AppState, 'addEventListener');
  const page = await show();
  await press('Detta un messaggio');
  await wait(29_000);
  await hear('ciao');
  await wait(29_000);
  expect(ears().isOpen).toBe(true);
  await wait(1_000);
  expect(ears().isOpen).toBe(false);

  await fireEvent.changeText(field(), '');
  await press('Detta un messaggio');
  await act(() => change.mock.calls.forEach(([, listener]) => listener('background')));
  expect(ears().isOpen).toBe(false);

  await press('Detta un messaggio');
  expect(ears().isOpen).toBe(true);
  await page.unmount();
  expect(ears().isOpen).toBe(false);
});

it('says why it cannot hear, for as long as it takes to read it', async () => {
  const phone = jest.replaceProperty(Platform, 'OS', 'web' as never);
  await show();
  await press('Detta un messaggio');
  await act(() => ears().listener.onClose('refused'));
  phone.restore();
  const [toast] = useFeedback.getState().toasts;
  expect(toast?.text).toMatch(/^Il browser non mi lascia usare il microfono/);
  expect(screen.getByRole('button', { name: 'Detta un messaggio' })).toBeOnTheScreen();
  await wait(5_000);
  expect(useFeedback.getState().toasts).toHaveLength(1);
  await wait(5_000);
  expect(useFeedback.getState().toasts).toEqual([]);
  // Nobody has said anything: there is nothing to explain.
  await press('Detta un messaggio');
  await act(() => ears().listener.onClose(null));
  expect(useFeedback.getState().toasts).toEqual([]);
});

it('is not offered where nobody can listen', async () => {
  mockCanHear = false;
  await show();
  expect(screen.queryByRole('button', { name: 'Detta un messaggio' })).toBeNull();
});
