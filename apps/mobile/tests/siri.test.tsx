import { API } from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import type * as React from 'react';
import { Platform } from 'react-native';
import type * as SafeArea from 'react-native-safe-area-context';
import More from '../app/(tabs)/more';
import Siri from '../app/settings/siri';
import { i18n } from '@/i18n';
import type * as Host from '@/services/host.web';
import { queryClient } from '@/services/query';
import { stopSpeaking } from '@/services/speech';
import { dropNotices } from '@/services/voice/notices';
import { capabilities, signIn } from './support';

/** How an iPhone opens the page where one talks with JARVIS, and what the page around the app asks of it. */

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  get router() {
    return mockRouter;
  },
  Redirect: ({ href }: { href: string }) => {
    mockRouter.replace(href);
    return null;
  },
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/services/speech', () => ({ stopSpeaking: jest.fn() }));
jest.mock('@/services/voice/notices', () => ({ dropNotices: jest.fn() }));

const { SafeAreaProvider } = jest.requireActual<typeof SafeArea>('react-native-safe-area-context');
const show = (page: React.ReactElement) =>
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 47, bottom: 34, left: 0, right: 0 },
      }}
    >
      <QueryClientProvider client={queryClient}>{page}</QueryClientProvider>
    </SafeAreaProvider>,
  );
const isApple = Platform.OS === 'ios';

beforeAll(async () => {
  await i18n.changeLanguage('it');
  await signIn();
  server.on(API.getCapabilities, capabilities);
});
beforeEach(() => jest.clearAllMocks());
afterAll(() => queryClient.clear());

describe('«Ehi Siri»', () => {
  it('is offered only where there is Siri', async () => {
    await show(<More />);
    await screen.findByRole('button', { name: 'Voce e personalità' });
    const row = screen.queryByRole('button', { name: 'Ehi Siri' });
    if (!isApple) return expect(row).toBeNull();
    await userEvent.press(row!);
    expect(mockRouter.push.mock.calls).toEqual([['/settings/siri']]);
  });

  it('leads to what is asked without opening the app, where a phone can reach the server', async () => {
    const first = await show(<Siri />);
    expect(screen.queryByRole('button', { name: /^Chiedi a JARVIS/ })).toBeNull();
    await first.unmount();
    queryClient.clear();
    server.on(API.getCapabilities, { ...capabilities, siri: true });
    const second = await show(<Siri />);
    if (isApple) {
      await userEvent.press(await screen.findByRole('button', { name: /^Chiedi a JARVIS/ }));
      expect(mockRouter.push.mock.calls).toEqual([['/settings/siri-ask']]);
    } else {
      // An address that opens the app of the phone is of no use to who reads it elsewhere.
      await waitFor(() => expect(mockRouter.replace.mock.calls).toEqual([['/settings/siri-ask']]));
    }
    await second.unmount();
    queryClient.clear();
    server.on(API.getCapabilities, capabilities);
  });

  it('is offered on a computer too, where one reads the steps while doing them', async () => {
    const browser = jest.replaceProperty(Platform, 'OS', 'web' as never);
    const first = await show(<More />);
    await screen.findByRole('button', { name: 'Voce e personalità' });
    expect(screen.queryByRole('button', { name: 'Ehi Siri' })).toBeNull();
    await first.unmount();
    queryClient.clear();
    server.on(API.getCapabilities, { ...capabilities, siri: true });
    const second = await show(<More />);
    await screen.findByRole('button', { name: 'Ehi Siri' });
    await second.unmount();
    browser.restore();
    queryClient.clear();
    server.on(API.getCapabilities, capabilities);
  });

  it('gives the address to paste, and promises only what an app can do', async () => {
    await show(<Siri />);
    screen.getByText('Di’ «Ehi Siri, parla con JARVIS»');
    screen.getByText('jarvis://voice');
    await userEvent.press(screen.getByRole('button', { name: 'Copia' }));
    expect(jest.mocked(Clipboard.setStringAsync).mock.calls).toEqual([['jarvis://voice']]);
    screen.getByText(/iPhone bloccato/);
    // This is about the browser.
    expect(screen.queryByText(/Safari/)).toBeNull();
  });
});

describe('in a browser', () => {
  const web = jest.requireActual<typeof Host>('@/services/host.web');
  const browser = globalThis as Record<string, unknown>;
  const before = { ...browser };
  const names = ['addEventListener', 'removeEventListener', 'document', 'location'];
  let around: EventTarget;
  let page: { content: string } | null;
  beforeEach(() => {
    around = new EventTarget();
    page = null;
    browser.addEventListener = around.addEventListener.bind(around);
    browser.removeEventListener = around.removeEventListener.bind(around);
    browser.document = { querySelector: () => page };
    browser.location = { origin: 'https://jarvis.example.com' };
  });
  afterEach(() => names.forEach((name) => (browser[name] = before[name])));

  it('the shortcut opens Safari, where the page is', () => {
    expect(web.talkAddress()).toBe('x-safari-https://jarvis.example.com/voice');
    page = { content: 'https://claude.ai/artifact/prova' };
    expect(web.talkAddress()).toBe('x-safari-https://claude.ai/artifact/prova#parla');
    // It cannot know it by itself.
    page = { content: '' };
    expect(web.talkAddress()).toBeNull();
  });

  it('the page around the app can open the voice, and silence it', () => {
    const ask = (name: string) => {
      const event = new Event(name, { cancelable: true });
      around.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const leave = web.followHost();
    expect(ask('jarvis:talk')).toBe(true);
    expect(mockRouter.push.mock.calls).toEqual([['/voice']]);
    expect(stopSpeaking).not.toHaveBeenCalled();
    ask('jarvis:quiet');
    expect(stopSpeaking).toHaveBeenCalledTimes(1);
    // The other window says what is still to be said.
    expect(dropNotices).toHaveBeenCalledTimes(1);
    leave();
    // Nobody answers: the page has to do it by itself.
    expect(ask('jarvis:talk')).toBe(false);
    ask('jarvis:quiet');
    expect(mockRouter.push).toHaveBeenCalledTimes(1);
    expect(stopSpeaking).toHaveBeenCalledTimes(1);
  });
});
