import { act, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Dimensions, StyleSheet, type ViewStyle } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthPage } from '@/components/auth-page';
import { Button } from '@/components/button';
import { DayPicker, TimePicker } from '@/components/date-picker';
import { DialogHost } from '@/components/feedback';
import { Field, Segmented } from '@/components/form';
import { Search } from '@/components/icons';
import { Markdown } from '@/components/markdown';
import { Header, Screen } from '@/components/screen';
import { SearchField } from '@/components/search-field';
import { Row } from '@/components/surface';
import { MAX_SCALE, Text } from '@/components/text';
import { i18n } from '@/i18n';
import { confirm } from '@/stores/feedback';

jest.mock('expo-router', () => ({
  useRouter: () => ({ back: jest.fn(), canGoBack: () => true }),
}));
jest.mock('@/components/nucleus', () => ({ Nucleus: () => null }));

/** The size of the text chosen in the settings of the phone. */
const enlarge = (fontScale: number) =>
  act(() => Dimensions.set({ window: { ...Dimensions.get('window'), fontScale } }));
const show = (page: ReactElement) =>
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 393, height: 852 },
        insets: { top: 59, bottom: 34, left: 0, right: 0 },
      }}
    >
      {page}
    </SafeAreaProvider>,
  );
const direction = (style: unknown) => StyleSheet.flatten(style as ViewStyle)?.flexDirection;

beforeAll(() => i18n.changeLanguage('it'));
beforeEach(() => enlarge(1));

it('never lets a text grow more than the page can hold', async () => {
  await show(
    <Screen
      header={<Header title="Titolo" subtitle="Sottotitolo" />}
      footer={<Button label="Salva" onPress={jest.fn()} />}
    >
      <Text variant="display">Ciao</Text>
      <Row title="Riga" subtitle="Dettaglio" />
      <Field label="Nome" hint="Come ti chiami" />
      <SearchField icon={Search} label="Cerca" value="" onChangeText={jest.fn()} />
      <Markdown text={'# Uno\n\nDue **tre**\n\n- quattro\n\n| a | b |\n|---|---|\n| c | d |'} />
      <DayPicker value="2027-01-03" onChange={jest.fn()} />
      <TimePicker value="09:30" onChange={jest.fn()} />
    </Screen>,
  );
  const texts = screen.root!.queryAll(({ type }) => type === 'Text' || type === 'TextInput');
  expect(texts.length).toBeGreaterThan(15);
  for (const { props } of texts) {
    expect(props.maxFontSizeMultiplier).toBeGreaterThan(1);
    expect(props.maxFontSizeMultiplier).toBeLessThanOrEqual(MAX_SCALE);
  }
});

it('puts the choices one under the other when they do not fit side by side', async () => {
  const options = [
    { value: 'a', label: 'Obiettivi' },
    { value: 'b', label: 'Automazioni' },
  ];
  await show(<Segmented label="Sezione" options={options} value="a" onChange={jest.fn()} />);
  expect(direction(screen.getByLabelText('Sezione').props.style)).toBe('row');
  await enlarge(2);
  expect(direction(screen.getByLabelText('Sezione').props.style)).toBe('column');
});

it('moves under the text what stands at the end of a row', async () => {
  await show(<Row title="Spesa al mercato" subtitle="Cibo" trailing={<Text>12,50 €</Text>} />);
  const inRow = () => screen.getByText('12,50 €').parent === screen.getByText('Cibo').parent;
  expect(inRow()).toBe(false);
  await enlarge(2);
  expect(inRow()).toBe(true);
  expect(screen.getByText('Spesa al mercato').props.numberOfLines).toBe(4);
});

it('puts the answers of a question one under the other', async () => {
  await show(<DialogHost />);
  await act(() => {
    void confirm({ title: 'Elimina', message: 'Per sempre?', action: 'Elimina per sempre' });
  });
  const answers = () =>
    direction(screen.getByRole('button', { name: 'Annulla' }).parent?.props.style);
  expect(answers()).toBe('row');
  await enlarge(2);
  expect(answers()).toBe('column-reverse');
});

it('keeps more room above the keyboard for an advice written large', async () => {
  await show(<AuthPage title="Accedi">{<Field label="Email" />}</AuthPage>);
  const room = () =>
    screen.root!.queryAll(({ props }) => 'bottomOffset' in props)[0]?.props.bottomOffset as number;
  const usual = room();
  await enlarge(3);
  expect(room()).toBe(usual * MAX_SCALE);
});
