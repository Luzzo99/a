import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import { Platform } from 'react-native';
import { Field } from '@/components/form';
import { Search } from '@/components/icons';
import { SearchField } from '@/components/search-field';
import { i18n } from '@/i18n';
import { isFloorFree } from '@/services/voice/floor';

it.each<[string, Partial<ComponentProps<typeof Field>>]>([
  ['a password, even when it is shown', { secure: true }],
  ['an email', { inputMode: 'email' }],
  ['an address', { inputMode: 'url' }],
  ['a technical text', { exact: true }],
])('leaves %s as it is typed', async (_, props) => {
  await render(<Field label="Campo" {...props} />);
  expect(screen.getByLabelText('Campo').props).toMatchObject({
    autoCapitalize: 'none',
    autoCorrect: false,
    spellCheck: false,
  });
});

it('lets the phone help with the other texts', async () => {
  await render(<Field label="Campo" />);
  const { autoCapitalize, autoCorrect, spellCheck } = screen.getByLabelText('Campo').props;
  expect([autoCapitalize, autoCorrect, spellCheck]).toEqual([undefined, undefined, undefined]);
});

it('says to the keyboard of Android that a password is one even when it is shown', async () => {
  await i18n.changeLanguage('it');
  await render(<Field label="Campo" secure />);
  const kind = () => {
    const { secureTextEntry, keyboardType } = screen.getByLabelText('Campo').props;
    return [secureTextEntry, keyboardType];
  };
  expect(kind()).toEqual([true, undefined]);
  const said = Platform.OS === 'android' ? 'visible-password' : undefined;
  for (let time = 0; time < 2; time += 1) {
    // Said in the same moment, showing the password would make the phone forget it.
    await fireEvent.press(screen.getByRole('button', { name: 'Mostra la password' }));
    expect(kind()).toEqual([false, undefined]);
    await waitFor(() => expect(kind()).toEqual([false, said]));
    await fireEvent.press(screen.getByRole('button', { name: 'Nascondi la password' }));
    expect(kind()).toEqual([true, undefined]);
  }
});

it.each(['a field', 'a search'])(
  'has the floor for who dictates in %s with the keyboard',
  async (what) => {
    const Box = ({ value }: { value: string }) =>
      what === 'a field' ? (
        <Field label="Campo" value={value} />
      ) : (
        <SearchField icon={Search} label="Campo" value={value} onChangeText={() => undefined} />
      );
    jest.useFakeTimers();
    try {
      const wait = (ms: number) => act(() => jest.advanceTimersByTime(ms));
      const { rerender, unmount } = await render(<Box value="Già scritto" />);
      expect(isFloorFree()).toBe(true);
      await fireEvent(screen.getByLabelText('Campo'), 'focus');
      for (const words of ['Già scritto Chiamare', 'Già scritto Chiamare il medico']) {
        // The first word takes its time, and so do the others for who is thinking.
        await wait(3_500);
        expect(isFloorFree()).toBe(false);
        await rerender(<Box value={words} />);
      }
      await wait(3_500);
      expect(isFloorFree()).toBe(false);
      await wait(1_000);
      expect(isFloorFree()).toBe(true);

      await rerender(<Box value="Domani" />);
      expect(isFloorFree()).toBe(false);
      // What was written has left, and nobody is writing in a field that is not there.
      await rerender(<Box value="" />);
      expect(isFloorFree()).toBe(true);
      await rerender(<Box value="Domani" />);
      await unmount();
      expect(isFloorFree()).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  },
);
