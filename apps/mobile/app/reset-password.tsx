import { isAppError } from '@jarvis/shared';
import { API, PASSWORD_MIN_LENGTH } from '@jarvis/types';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { AuthPage } from '@/components/auth-page';
import { Button } from '@/components/button';
import { Field } from '@/components/form';
import { Text } from '@/components/text';
import { useAuthForm } from '@/hooks/use-auth-form';
import { useTranslation } from '@/i18n';
import { UserError } from '@/services/errors';
import { endSession, publicApi } from '@/services/session';
import { showToast } from '@/stores/feedback';

/** Opened by the link received by email: `jarvis://reset-password?token=…`. */
export default function ResetPassword() {
  const { t } = useTranslation();
  const router = useRouter();
  const { token } = useLocalSearchParams<{ token?: string }>();
  const [password, setPassword] = useState('');
  const form = useAuthForm();

  const submit = () =>
    form.submit(password.length >= PASSWORD_MIN_LENGTH && token != null, async () => {
      try {
        await publicApi.call(API.resetPassword, { body: { token: token ?? '', password } });
      } catch (error) {
        const expired = isAppError(error) && error.code === 'unauthenticated';
        throw expired ? new UserError(t('auth.resetExpired')) : error;
      }
      // The server has closed every session, the one on this phone included.
      await endSession();
      showToast(t('auth.resetDone'), { tone: 'success' });
      router.replace('/login');
    });

  return (
    <AuthPage
      title={t('auth.resetTitle')}
      text={t(token ? 'auth.resetText' : 'auth.resetInvalid')}
      busy={form.busy}
    >
      {token ? (
        <>
          <Field
            label={t('auth.newPassword')}
            hint={t('auth.passwordHint', { count: PASSWORD_MIN_LENGTH })}
            value={password}
            onChangeText={setPassword}
            error={form.passwordError(password)}
            secure
            autoComplete="new-password"
            onSubmitEditing={() => void submit()}
          />
          {form.error && (
            <Text variant="callout" tone="danger" role="alert">
              {form.error}
            </Text>
          )}
          <Button
            kind="primary"
            label={t('common.save')}
            busy={form.busy}
            onPress={() => void submit()}
          />
        </>
      ) : (
        <Button label={t('errors.toHome')} onPress={() => router.replace('/')} />
      )}
    </AuthPage>
  );
}
