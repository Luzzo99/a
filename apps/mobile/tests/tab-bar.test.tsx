import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type * as SystemSpeech from 'expo-speech';
import type { ReactNode } from 'react';
import { StyleSheet, type ViewStyle } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppError } from '@jarvis/shared';
import { API, DEFAULT_SETTINGS } from '@jarvis/types';
import TabsLayout from '../app/(tabs)/_layout';
import { i18n } from '@/i18n';
import { queryClient } from '@/services/query';
import { speak, useSpeech } from '@/services/speech';
import { capabilities, signIn } from './support';

const mockTabs = ['index', 'chats', 'activity', 'more'].map((name) => ({ key: name, name }));
const mockRouter = { push: jest.fn() };
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  get router() {
    return mockRouter;
  },
}));
jest.mock('expo-router/js-tabs', () => ({
  Tabs: Object.assign(
    ({ tabBar }: { tabBar: (props: object) => ReactNode }) =>
      tabBar({ state: { routes: mockTabs, index: 0 } }),
    { Screen: () => null },
  ),
}));
jest.mock('@/components/nucleus', () => ({ Nucleus: () => null }));
const mockAsked: SystemSpeech.SpeechOptions[] = [];
jest.mock('expo-speech', () => ({
  speak: (_text: string, options: SystemSpeech.SpeechOptions) => mockAsked.push(options),
  stop: jest.fn(),
}));

type Element = NonNullable<typeof screen.root>;
/** What a finger would meet, from the back to the front. */
function touchable(element: Element): Element[] {
  const { pointerEvents, style } = element.props as { pointerEvents?: string; style?: unknown };
  const touches = pointerEvents ?? StyleSheet.flatten(style as ViewStyle)?.pointerEvents;
  if (touches === 'none') return [];
  const inside = element.children.filter((child) => typeof child !== 'string');
  return [...(touches === 'box-none' ? [] : [element]), ...inside.flatMap(touchable)];
}

beforeAll(async () => {
  await i18n.changeLanguage('it');
  await signIn();
});
beforeEach(() => {
  server
    .on(API.getCapabilities, capabilities)
    .on(API.getSettings, DEFAULT_SETTINGS)
    .on(API.getDashboard, () => {
      throw new AppError('forbidden', 'Non serve a questa prova');
    });
});
afterAll(() => queryClient.clear());

const show = () =>
  render(
    <QueryClientProvider client={queryClient}>
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 393, height: 852 },
          insets: { top: 59, bottom: 34, left: 0, right: 0 },
        }}
      >
        <TabsLayout />
      </SafeAreaProvider>
    </QueryClientProvider>,
  );

it('takes only the touches on the bar: the page can be used all around it', async () => {
  await show();
  const area = screen.getByRole('button', { name: 'Parla con JARVIS' }).parent!.parent!;
  // It goes from side to side of the screen, and down to its end.
  expect(StyleSheet.flatten(area.props.style as ViewStyle)).toMatchObject({ left: 0, right: 0 });
  const [bar, ...inside] = touchable(area);
  expect(StyleSheet.flatten(bar!.props.style as ViewStyle)).toMatchObject({ maxWidth: 460 });
  // Everything else that takes touches is inside the bar.
  const isInBar = (element: Element | null): boolean =>
    element !== null && (element === bar || isInBar(element.parent));
  expect(inside.length).toBeGreaterThan(5);
  expect(inside.every(isInBar)).toBe(true);
});

it('silences JARVIS from every page, and otherwise leads where one talks with him', async () => {
  await show();
  await act(() => speak('notice', 'Signore, un promemoria: Annaffiare'));
  await act(async () => undefined);
  await act(() => mockAsked[0]?.onStart?.());
  await fireEvent.press(screen.getByRole('button', { name: 'Interrompi JARVIS' }));
  expect(useSpeech.getState().messageId).toBeNull();
  expect(mockRouter.push).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Parla con JARVIS' }));
  expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/voice', params: {} });
});
