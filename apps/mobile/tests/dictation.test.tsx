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
import { stopSpeaking } from '@/services/speech';
import type { EarsListener } from '@/services/voice/ears';
import { useFeedback } from '@/stores/feedback';
import { capabilities, signIn } from './support';

/** Dictating a message where the browser has ears, and the server has none. */

jest.mock('expo-router', () => ({ useRouter: () => ({}), router: {} }));
jest.mock('@/services/speech', () => ({ stopSpeaking: jest.fn() }));
jest.mock('@/services/voice/platform', () => ({ allowMicrophone: jest.fn() }));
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
const show = () =>
  render(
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
    </SafeAreaProvider>,
  );
const field = () => screen.getByLabelText('Scrivi');
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const ears = () => mockEars.at(-1) as (typeof mockEars)[number];
const hear = (words: string) => act(() => ears().listener.onWords(words, false));
const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));

beforeEach(async () => {
  await i18n.changeLanguage('it');
  await signIn();
  mockEars.length = 0;
  mockCanHear = true;
  mockOwnEars = false;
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
  await hear('Compra il latte.');
  expect(ears().isOpen).toBe(false);
  expect(field().props.value).toBe('Compra il latte.');
  await press('Invia');
  expect(onSend).toHaveBeenLastCalledWith({ content: 'Compra il latte.', attachments: [] });

  // A noise that goes on does not keep them open for ever.
  await press('Detta un messaggio');
  await hear('ciao');
  for (let count = 0; count < 3; count += 1) {
    await wait(10_000);
    await hear('ciao');
  }
  expect(ears().isOpen).toBe(false);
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
