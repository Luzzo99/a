import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import { Platform } from 'react-native';
import { Field } from '@/components/form';
import { i18n } from '@/i18n';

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
