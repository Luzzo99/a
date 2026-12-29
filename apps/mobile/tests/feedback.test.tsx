import { AppError } from '@jarvis/shared';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import { AccessibilityInfo } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DialogHost, ToastHost } from '@/components/feedback';
import { i18n } from '@/i18n';
import { prompt, showError, showToast, useFeedback } from '@/stores/feedback';

type Question = Parameters<typeof prompt>[0];

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, bottom: 34, left: 0, right: 0 },
};
const show = () =>
  render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ToastHost />
      <DialogHost />
    </SafeAreaProvider>,
  );
const shown = () => useFeedback.getState().toasts.map(({ text }) => text);

beforeAll(() => i18n.changeLanguage('it'));
beforeEach(() => useFeedback.setState({ toasts: [], dialog: null }));

describe('the notices', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('do not hide each other, and each one stays its time', async () => {
    await show();
    await act(() => showToast('Annaffia le piante'));
    await act(() => jest.advanceTimersByTime(1_000));
    await act(() => showToast('Avviata'));
    screen.getByText('Annaffia le piante');
    screen.getByText('Avviata');
    await act(() => jest.advanceTimersByTime(3_100));
    expect(shown()).toEqual(['Avviata']);
    await act(() => jest.advanceTimersByTime(1_000));
    expect(shown()).toEqual([]);
  });

  it('are read by the screen reader, unless JARVIS says them himself', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    await show();
    await act(() => showToast('Annaffia le piante'));
    expect(announce).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert')).toHaveTextContent('Annaffia le piante');
    // They stay for as long as he is saying them.
    let finish: () => void = () => undefined;
    const until = new Promise<void>((resolve) => (finish = resolve));
    await act(() => showToast('Annaffia le piante', { until, isSaid: true }));
    await act(() => jest.advanceTimersByTime(60_000));
    expect(shown()).toEqual(['Annaffia le piante']);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button')).toHaveTextContent('Annaffia le piante');
    await act(async () => finish());
    await act(() => jest.advanceTimersByTime(3_900));
    expect(shown()).toEqual(['Annaffia le piante']);
    await act(() => jest.advanceTimersByTime(200));
    expect(shown()).toEqual([]);
    announce.mockRestore();
  });

  it('are never too many, nor twice the same', async () => {
    await show();
    await act(() => ['uno', 'due', 'tre', 'due', 'quattro'].forEach((text) => showToast(text)));
    expect(shown()).toEqual(['tre', 'due', 'quattro']);
  });

  it('close at a touch and lead where they say', async () => {
    const onPress = jest.fn();
    await show();
    await act(() => {
      showToast('Da approvare', { onPress });
      showToast('Avviata');
    });
    await userEvent
      .setup({ advanceTimers: jest.advanceTimersByTime })
      .press(screen.getByText('Da approvare'));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(shown()).toEqual(['Avviata']);
  });
});

it('a consent that is missing is a page to read, not an error', () => {
  showError(new AppError('consent_required', 'Serve il tuo consenso'));
  expect(router.push).toHaveBeenCalledWith('/consent');
  expect(shown()).toEqual([]);
  showError(new AppError('conflict', 'Già concluso'));
  expect(shown()).toEqual(['Già concluso']);
});

describe('a question that wants a text', () => {
  /** The promise is in an object, or waiting for the page would wait for the answer too. */
  async function ask(question: Question): Promise<{ answer: Promise<string | null> }> {
    await show();
    let answer: Promise<string | null> | undefined;
    await act(() => {
      answer = prompt(question);
    });
    return { answer: answer! };
  }

  it('waits for one', async () => {
    const { answer } = await ask({ title: 'Rinomina', placeholder: 'Nuovo nome', action: 'Salva' });
    await userEvent.press(screen.getByRole('button', { name: 'Salva' }));
    expect(useFeedback.getState().dialog).not.toBeNull();
    await userEvent.type(screen.getByLabelText('Nuovo nome'), ' Casa ');
    await userEvent.press(screen.getByRole('button', { name: 'Salva' }));
    expect(await answer).toBe('Casa');
  });

  it('takes a password as it is', async () => {
    const question = { title: 'Elimina', placeholder: 'Password', action: 'Elimina', secure: true };
    const { answer } = await ask(question);
    await userEvent.type(screen.getByLabelText('Password'), ' tre gatti blu ');
    await userEvent.press(screen.getByRole('button', { name: 'Elimina' }));
    expect(await answer).toBe(' tre gatti blu ');
  });

  it('accepts none, when it is optional', async () => {
    const { answer } = await ask({ title: 'Commento', action: 'Invia', optional: true });
    await userEvent.press(screen.getByRole('button', { name: 'Invia' }));
    expect(await answer).toBe('');
  });
});
