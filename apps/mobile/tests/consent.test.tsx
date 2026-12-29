import { AppError } from '@jarvis/shared';
import { API, DEFAULT_SETTINGS } from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Consent from '../app/consent';
import { Composer } from '@/components/composer';
import { useDraft } from '@/hooks/use-draft';
import { i18n } from '@/i18n';
import { firstTimeAsking } from '@/services/consent';
import { queryClient } from '@/services/query';
import { useSession } from '@/services/session';
import { useFeedback } from '@/stores/feedback';
import { capabilities, signIn, user } from './support';

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter }));
jest.mock('@/hooks/use-dictation', () => ({
  useDictation: () => ({
    available: false,
    phase: 'idle',
    toggle: jest.fn(),
    stop: jest.fn(),
    finish: () => false,
  }),
}));

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, bottom: 34, left: 0, right: 0 },
};
const show = (element: React.ReactElement) =>
  render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <QueryClientProvider client={queryClient}>{element}</QueryClientProvider>
    </SafeAreaProvider>,
  );
function Writing() {
  return <Composer placeholder="Scrivi" draft={useDraft()} onSend={jest.fn()} />;
}
const consent = async (aiConsentAt: string | null) =>
  useSession.setState({ user: { ...user, aiConsentAt } });
const press = (name: string) => userEvent.press(screen.getByRole('button', { name }));

beforeAll(async () => {
  await i18n.changeLanguage('it');
  await signIn();
});
afterAll(() => queryClient.clear());
beforeEach(async () => {
  jest.clearAllMocks();
  queryClient.clear();
  useFeedback.setState({ toasts: [] });
  server.reset();
  server
    .on(API.getCapabilities, { ...capabilities, ai: 'openai' })
    .on(API.getSettings, DEFAULT_SETTINGS);
  await consent(null);
});

describe('who has not agreed yet', () => {
  it('finds the question in the place of the text to write', async () => {
    await show(<Writing />);
    await screen.findByText(/ha bisogno del tuo consenso/);
    expect(screen.queryByLabelText('Scrivi')).toBeNull();
    await press('Leggi e scegli');
    expect(mockRouter.push).toHaveBeenCalledWith('/consent');
  });

  it('can agree, and the server knows it', async () => {
    const at = '2026-05-01T10:00:00.000Z';
    server.on(API.setAiConsent, { ...user, aiConsentAt: at });
    await show(<Consent />);
    // Who receives what has to be said before the answer.
    screen.getByText(/OpenAI/);
    screen.getByText(/i messaggi che scrivi con le foto e i file che alleghi, la tua voce/);
    await press('Acconsento');
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(server.received(API.setAiConsent).map(({ body }) => body)).toEqual([{ granted: true }]);
    expect(useSession.getState().user?.aiConsentAt).toBe(at);
  });

  it('knows that Claude answers with their own plan, from the computer of JARVIS', async () => {
    server.on(API.getCapabilities, { ...capabilities, ai: 'claude' });
    await show(<Consent />);
    await screen.findByText(/con il tuo piano Claude, attraverso il computer dove gira JARVIS/);
    screen.getByText(/L’indirizzo email dell’account, la password/);
    expect(screen.queryByText(/OpenAI|browser|la tua voce/)).toBeNull();
  });

  it('can go on without, and nothing is sent', async () => {
    await show(<Consent />);
    await press('Non ora');
    expect(mockRouter.back).toHaveBeenCalled();
    expect(server.received(API.setAiConsent)).toEqual([]);
  });

  it('is told when the server could not write it down', async () => {
    server.on(API.setAiConsent, () => {
      throw new AppError('internal_error', 'Errore del server');
    });
    await show(<Consent />);
    await press('Acconsento');
    await waitFor(() => expect(useFeedback.getState().toasts[0]?.text).toBe('Errore del server'));
    expect(mockRouter.back).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Acconsento' })).toBeEnabled();
  });
});

it('who has agreed writes as always', async () => {
  await consent('2026-05-01T10:00:00.000Z');
  await show(<Writing />);
  await screen.findByLabelText('Scrivi');
});

it('nothing is asked by a server that sends nothing to anybody', async () => {
  server.on(API.getCapabilities, capabilities);
  await show(<Writing />);
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  screen.getByLabelText('Scrivi');
});

it('the question comes by itself only once for each account', async () => {
  expect(await firstTimeAsking('anna')).toBe(true);
  expect(await firstTimeAsking('anna')).toBe(false);
  expect(await firstTimeAsking('marco')).toBe(true);
});
