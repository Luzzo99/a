import { render, screen } from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import { Field } from '@/components/form';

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
