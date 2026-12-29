import { AppError } from '@jarvis/shared';
import { API, DEFAULT_SETTINGS } from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type * as SystemSpeech from 'expo-speech';
import { Deck } from '@/components/deck';
import { i18n } from '@/i18n';
import { queryClient } from '@/services/query';
import { speak, useSpeech } from '@/services/speech';
import { dropNotices } from '@/services/voice/notices';
import { capabilities, signIn } from './support';

const mockRouter = { push: jest.fn() };
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  get router() {
    return mockRouter;
  },
}));
const mockMoods: string[] = [];
jest.mock('@/components/nucleus', () => ({
  Nucleus: ({ mood }: { mood: string }) => {
    mockMoods.push(mood);
    return null;
  },
}));
const mockAsked: SystemSpeech.SpeechOptions[] = [];
jest.mock('expo-speech', () => ({
  speak: (_text: string, options: SystemSpeech.SpeechOptions) => mockAsked.push(options),
  stop: jest.fn(),
}));

jest.mock('@/services/voice/notices', () => ({ dropNotices: jest.fn() }));

beforeAll(async () => {
  await i18n.changeLanguage('it');
  await signIn();
});
afterAll(() => queryClient.clear());

it('is silenced with a touch on the nucleus, which otherwise begins to talk with him', async () => {
  server
    .on(API.getCapabilities, capabilities)
    .on(API.getSettings, DEFAULT_SETTINGS)
    .on(API.getDashboard, () => {
      throw new AppError('forbidden', 'Non serve a questa prova');
    });
  await render(
    <QueryClientProvider client={queryClient}>
      <Deck size={200} busy={false} />
    </QueryClientProvider>,
  );
  screen.getByText('Tocchi il nucleo per parlare');
  await act(() => speak('notice', 'Signore, un promemoria: Annaffiare'));
  await act(() => mockAsked[0]?.onStart?.());
  expect(mockMoods.at(-1)).toBe('speaking');
  screen.getByText('Un tocco e mi fermo');
  expect(screen.queryByText('Tocchi il nucleo per parlare')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Interrompi JARVIS' }));
  expect(useSpeech.getState().messageId).toBeNull();
  // Neither does he go on with what else he had to say.
  expect(dropNotices).toHaveBeenCalledTimes(1);
  expect(mockRouter.push).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Parla con JARVIS' }));
  expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/voice', params: {} });
});
