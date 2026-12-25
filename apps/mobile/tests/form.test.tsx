import { render, screen } from '@testing-library/react-native';
import { Field } from '@/components/form';

it('does not ask an iPhone for a strong password, which can take the keyboard away', async () => {
  await render(<Field label="Password" secure autoComplete="new-password" />);
  expect(screen.getByLabelText('Password').props).toMatchObject({
    autoComplete: 'new-password',
    textContentType: 'password',
  });
});

it('leaves the other fields to the system', async () => {
  await render(<Field label="Email" autoComplete="email" />);
  expect(screen.getByLabelText('Email').props.textContentType).toBeUndefined();
});
