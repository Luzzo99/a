import { AppError } from '@jarvis/shared';
import { API, DEFAULT_SETTINGS } from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Text } from 'react-native';
import { SafeAreaProvider, type Metrics } from 'react-native-safe-area-context';
import Home from '../app/(tabs)/index';
import Chat from '../app/chat/[id]';
import { AuthPage } from '@/components/auth-page';
import { Field } from '@/components/form';
import { Screen } from '@/components/screen';
import { i18n } from '@/i18n';
import { queryClient } from '@/services/query';
import { space, typography } from '@/theme';
import { capabilities, signIn } from './support';

const mockRouter = { push: jest.fn(), back: jest.fn(), canGoBack: () => true };
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  router: mockRouter,
  useIsFocused: () => true,
  useFocusEffect: () => undefined,
  useLocalSearchParams: () => ({ id: 'new' }),
}));
jest.mock('@shopify/flash-list', () => ({ FlashList: () => null }));
jest.mock('@/components/nucleus', () => ({ Nucleus: () => null }));
jest.mock('@/hooks/use-dictation', () => ({
  useDictation: () => ({
    available: false,
    phase: 'idle',
    toggle: jest.fn(),
    stop: jest.fn(),
    finish: () => false,
  }),
}));

const IPHONE: Metrics = {
  frame: { x: 0, y: 0, width: 393, height: 852 },
  insets: { top: 59, bottom: 34, left: 0, right: 0 },
};
const show = (page: ReactElement) =>
  render(
    <SafeAreaProvider initialMetrics={IPHONE}>
      <QueryClientProvider client={queryClient}>{page}</QueryClientProvider>
    </SafeAreaProvider>,
  );
const drawn = (prop: string) => screen.root?.queryAll((node) => prop in node.props)[0];

/** Under the caret, which the library follows, an iPhone counts 30 points of a box 52 high. */
const REST_OF_BOX = 30;
const FIELD_AND_HINT = REST_OF_BOX + space.sm + 2 * typography.caption.lineHeight;

beforeAll(async () => {
  await i18n.changeLanguage('it');
  await signIn();
});
afterAll(() => queryClient.clear());
beforeEach(() => {
  server.reset();
  server
    .on(API.getCapabilities, capabilities)
    .on(API.getSettings, DEFAULT_SETTINGS)
    .on(API.listAgents, { items: [] })
    .on(API.getDashboard, () => {
      throw new AppError('forbidden', 'Non serve a questa prova');
    });
});

const field = <Field label="Email" />;
it.each([
  ['before signing in', () => <AuthPage title="Accedi">{field}</AuthPage>],
  ['of a form', () => <Screen form>{field}</Screen>],
])('keeps a field and its hint above the keyboard in a page %s', async (_, page) => {
  await show(page());
  expect(drawn('bottomOffset')?.props.bottomOffset).toBeGreaterThan(FIELD_AND_HINT);
});

it('keeps the button of a form between the field and the keyboard', async () => {
  await show(
    <Screen form footer={<Text>Salva</Text>}>
      <Field label="Titolo" />
    </Screen>,
  );
  const footer = drawn('offset')!;
  // It rises with the keyboard, without the space for the bottom edge of the screen.
  expect(footer.props).toMatchObject({ enabled: true, offset: { opened: 34 - space.md } });
  await fireEvent(footer, 'layout', { nativeEvent: { layout: { height: 98 } } });
  const taken = 98 - 34 + space.md;
  expect(drawn('bottomOffset')?.props.bottomOffset).toBeGreaterThan(taken + FIELD_AND_HINT);
});

it('leaves the button of the other pages where it is', async () => {
  await show(<Screen footer={<Text>Parla</Text>}>{null}</Screen>);
  expect(drawn('offset')?.props).toMatchObject({ enabled: false });
  expect(drawn('bottomOffset')).toBeUndefined();
});

it('keeps the box of the messages above the keyboard at Home too', async () => {
  await show(<Home />);
  screen.getByLabelText('Chiedi a JARVIS');
  expect(drawn('bottomOffset')?.props.bottomOffset).toBeGreaterThan(REST_OF_BOX);
});

it('puts the box of the messages right above the keyboard in a conversation', async () => {
  await show(<Chat />);
  screen.getByLabelText('Scrivi a JARVIS');
  const lifted = drawn('keyboardVerticalOffset')?.props.keyboardVerticalOffset;
  expect(IPHONE.insets.bottom + lifted).toBe(space.md);
});
