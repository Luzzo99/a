import { AppError } from '@jarvis/shared';
import { API } from '@jarvis/types';
import { render, screen, userEvent } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import ResetPassword from '../app/reset-password';
import { i18n } from '@/i18n';

const mockRouter = { replace: jest.fn() };
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({ token: 'token-of-the-email' }),
}));
jest.mock('@/components/nucleus', () => ({ Nucleus: () => null }));

beforeEach(() => server.reset());

it.each([
  ['it', 'Password troppo facile da indovinare', 'Il link è scaduto o è già stato usato'],
  ['en', 'This password is too easy to guess', 'The link has expired or was already used'],
])(
  'says in the language of the app why a password cannot be used (%s)',
  async (language, weak, expired) => {
    await i18n.changeLanguage(language);
    await render(
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 393, height: 852 },
          insets: { top: 59, bottom: 34, left: 0, right: 0 },
        }}
      >
        <ResetPassword />
      </SafeAreaProvider>,
    );
    const save = () => userEvent.press(screen.getByRole('button', { name: i18n.t('common.save') }));
    await userEvent.type(screen.getByLabelText(i18n.t('auth.newPassword')), 'aaaaaaaaaa');

    server.on(API.resetPassword, () => {
      throw new AppError('validation_error', 'Password debole', { details: { field: 'password' } });
    });
    await save();
    expect(await screen.findByRole('alert')).toHaveTextContent(new RegExp(weak));

    server.on(API.resetPassword, () => {
      throw new AppError('unauthenticated', 'Il link non vale');
    });
    await save();
    expect(await screen.findByText(new RegExp(expired))).toBeTruthy();
    expect(mockRouter.replace).not.toHaveBeenCalled();

    server.on(API.resetPassword);
    await save();
    expect(mockRouter.replace).toHaveBeenCalledWith('/login');
    expect(server.received(API.resetPassword).at(-1)?.body).toEqual({
      token: 'token-of-the-email',
      password: 'aaaaaaaaaa',
    });
  },
);
