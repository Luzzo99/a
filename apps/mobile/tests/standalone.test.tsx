import { AppError } from '@jarvis/shared';
import { API, DEFAULT_SETTINGS, STANDALONE_ACCOUNT } from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import type * as React from 'react';
import type * as SafeArea from 'react-native-safe-area-context';
import Activity from '../app/(tabs)/activity';
import More from '../app/(tabs)/more';
import Login from '../app/(auth)/login';
import Automation from '../app/automations/[id]';
import Computers from '../app/computers';
import Consent from '../app/consent';
import Privacy from '../app/settings/privacy';
import Voice from '../app/voice';
import { DialogHost } from '@/components/feedback';
import { i18n } from '@/i18n';
import { readCapabilities } from '@/services/capabilities';
import { INSTALL_LINE } from '@/services/computers';
import { queryClient } from '@/services/query';
import { endSession, useSession } from '@/services/session';
import { useFeedback } from '@/stores/feedback';
import { capabilities, session, signIn, user } from './support';

/** What changes when the server lives inside the page, together with the app. */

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
  router: mockRouter,
  Link: () => null,
  useLocalSearchParams: () => mockParams,
  useFocusEffect: () => undefined,
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/components/nucleus', () => ({ Nucleus: () => null }));
jest.mock('@/services/voice/call', () => ({}));
jest.mock('@/services/voice/platform', () => ({}));

const { SafeAreaProvider } = jest.requireActual<typeof SafeArea>('react-native-safe-area-context');
const show = (page: React.ReactElement) =>
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 47, bottom: 34, left: 0, right: 0 },
      }}
    >
      <QueryClientProvider client={queryClient}>
        {page}
        <DialogHost />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
const press = async (name: string | RegExp) =>
  userEvent.press(await screen.findByRole('button', { name }));
const never = () => {
  throw new AppError('invalid_credentials', 'Email o password non corretti');
};

beforeEach(async () => {
  jest.clearAllMocks();
  mockParams = {};
  queryClient.clear();
  useFeedback.setState({ toasts: [], dialog: null });
  server.reset();
  server.on(API.getCapabilities, { ...capabilities, ai: 'claude', standalone: true });
  server.on(API.logout);
  await i18n.changeLanguage('it');
  await readCapabilities();
});
afterAll(() => queryClient.clear());

describe('the first time', () => {
  beforeEach(() => endSession());

  it('asks for a name and nothing else', async () => {
    server.on(API.login, never).on(API.register, session());
    await show(<Login />);
    // Not even for an instant.
    expect(screen.queryByLabelText('Email')).toBeNull();
    const name = await screen.findByLabelText('Il tuo nome');
    screen.getByText(/si salva solo in questo browser/);
    screen.getByText(/Mancano le notifiche a pagina chiusa/);
    await press('Inizia');
    screen.getByText('Scrivi un nome');
    expect(server.received(API.register)).toEqual([]);
    await userEvent.type(name, 'Luca');
    // It is what JARVIS calls people, unless they want something else.
    screen.getByText('Come devo chiamarti?');
    expect(screen.getByRole('tab', { name: 'Signore' })).toBeSelected();
    await press('Inizia');
    await waitFor(() => expect(useSession.getState().user).toEqual(user));
    expect(server.received(API.register)[0]?.body).toMatchObject({
      ...STANDALONE_ACCOUNT,
      displayName: 'Luca',
      address: 'signore',
    });
  });

  it.each([
    ['Signora', 'signora'],
    ['Per nome', ''],
  ])('lets one choose to be called: %s', async (choice, address) => {
    server.on(API.login, never).on(API.register, session());
    await show(<Login />);
    await userEvent.type(await screen.findByLabelText('Il tuo nome'), 'Anna');
    await userEvent.press(screen.getByRole('tab', { name: choice }));
    await press('Inizia');
    await waitFor(() => expect(server.received(API.register)).toHaveLength(1));
    expect(server.received(API.register)[0]?.body.address).toBe(address);
  });

  it('says what went wrong', async () => {
    server.on(API.login, never).on(API.register, () => {
      throw new AppError('internal_error', 'Si è verificato un errore interno');
    });
    await show(<Login />);
    await userEvent.type(await screen.findByLabelText('Il tuo nome'), 'Luca');
    await press('Inizia');
    await screen.findByRole('alert');
    expect(useSession.getState().user).toBeNull();
  });

  it('is only once: who comes back asks for nothing', async () => {
    server.on(API.login, session());
    await show(<Login />);
    await waitFor(() => expect(useSession.getState().user).toEqual(user));
    expect(screen.queryByLabelText('Il tuo nome')).toBeNull();
  });

  it('is in the language of the browser', async () => {
    await i18n.changeLanguage('en');
    server.on(API.login, never);
    await show(<Login />);
    await screen.findByText('What is your name?');
    screen.getByRole('button', { name: 'Start' });
    screen.getByText(/saved only in this browser/);
  });
});

describe('inside', () => {
  beforeEach(() => signIn());

  it('hides what has no use there', async () => {
    await show(<More />);
    await screen.findByText('Dati e privacy');
    for (const missing of ['Servizi collegati', 'Esci', user.email]) {
      expect(screen.queryByText(missing)).toBeNull();
    }
    await press('Sicurezza');
    expect(mockRouter.push).toHaveBeenLastCalledWith('/settings/security');
    screen.getByText(user.displayName);
    screen.getByText(/Questa è una prova di JARVIS/);
  });

  it('names who receives what is written', async () => {
    await signIn();
    useSession.setState({ user: { ...user, aiConsentAt: null } });
    await show(<Consent />);
    await screen.findByText(/intelligenza artificiale di Anthropic/);
    screen.getByText(/contano nel tuo piano Claude/);
    screen.getByText(/si salvano solo in questo browser/);
    expect(screen.queryByText(/OpenAI/)).toBeNull();
    // A page cannot listen: it must not say that the voice is sent.
    expect(screen.queryByText(/la tua voce/)).toBeNull();
  });

  it('starts again from nothing, after asking', async () => {
    server
      .on(API.getSettings, () => {
        throw new AppError('not_found', 'no');
      })
      .on(API.listMemories, { items: [], nextCursor: null, total: 0 })
      .on(API.deleteAccount);
    await show(<Privacy />);
    expect(screen.queryByText('Elimina account')).toBeNull();
    await press(/^Ricomincia da capo/);
    await screen.findByText(/Verranno cancellati per sempre/);
    expect(server.received(API.deleteAccount)).toEqual([]);
    const buttons = screen.getAllByRole('button', { name: /^Ricomincia da capo/ });
    await userEvent.press(buttons.at(-1)!);
    await waitFor(() => expect(useSession.getState().user).toBeNull());
    expect(server.received(API.deleteAccount)[0]?.body).toEqual({
      password: STANDALONE_ACCOUNT.password,
      confirm: 'ELIMINA',
    });
    expect(useFeedback.getState().toasts).toMatchObject([{ text: 'Tutto cancellato' }]);
  });

  it('promises reminders and the summary of the day, and only while the page is open', async () => {
    server.on(API.listAutomations, { items: [] });
    mockParams = { view: 'automations' };
    const { unmount } = await show(<Activity />);
    await screen.findByText('Promemoria e riepilogo della giornata, all’ora che decidi tu.');
    await unmount();

    mockParams = { id: 'new' };
    await show(<Automation />);
    await screen.findByText(/Suona mentre la pagina è aperta/);
    screen.getByText('Dirmi la giornata');
    expect(screen.queryByText('Svolgere un compito')).toBeNull();
  });

  it('says how to have JARVIS on a PC, which a page cannot reach', async () => {
    const { unmount } = await show(<More />);
    await press('Computer');
    expect(mockRouter.push).toHaveBeenCalledWith('/computers');
    await unmount();

    await show(<Computers />);
    await screen.findByText('JARVIS sul tuo PC con Windows');
    screen.getByText(/Ciò che hai scritto in questa pagina resta qui/);
    screen.getByText(INSTALL_LINE);
    await press('Copia');
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(INSTALL_LINE);
    // Here there is nothing to link, and no list to ask for.
    expect(screen.queryByRole('button', { name: 'Collega un computer' })).toBeNull();
    expect(server.received(API.listComputers)).toEqual([]);
  });

  it('can be talked to with the microphone of the keyboard', async () => {
    server.on(API.getSettings, DEFAULT_SETTINGS);
    server.on(API.listApprovals, { items: [], nextCursor: null });
    server.on(API.listGoals, { items: [], nextCursor: null });
    await show(<Voice />);
    await screen.findByText(/Tocchi il campo qui sotto e poi il microfono della tastiera/);
    screen.getByLabelText('Parla o scrivi a JARVIS');
  });
});
