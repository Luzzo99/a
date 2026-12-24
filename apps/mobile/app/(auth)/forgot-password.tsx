import { API, EmailSchema } from '@jarvis/types';
import { useState } from 'react';
import { AuthPage } from '@/components/auth-page';
import { Button } from '@/components/button';
import { Field } from '@/components/form';
import { useBack } from '@/components/screen';
import { Text } from '@/components/text';
import { useAuthForm } from '@/hooks/use-auth-form';
import { useTranslation } from '@/i18n';
import { publicApi } from '@/services/session';

export default function ForgotPassword() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const form = useAuthForm();
  const goBack = useBack();

  const submit = () =>
    form.submit(EmailSchema.safeParse(email).success, async () => {
      await publicApi.call(API.forgotPassword, { body: { email } });
      setSent(true);
    });

  return (
    <AuthPage
      title={t('auth.forgotTitle')}
      text={sent ? t('auth.forgotSent') : t('auth.forgotText')}
      busy={form.busy}
    >
      {!sent && (
        <>
          <Field
            label={t('auth.email')}
            value={email}
            onChangeText={setEmail}
            error={form.emailError(email)}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            inputMode="email"
            onSubmitEditing={() => void submit()}
          />
          {form.error && (
            <Text variant="callout" tone="danger" role="alert">
              {form.error}
            </Text>
          )}
          <Button
            kind="primary"
            label={t('auth.forgotSend')}
            busy={form.busy}
            onPress={() => void submit()}
          />
        </>
      )}
      <Button kind="ghost" label={t('common.back')} onPress={goBack} />
    </AuthPage>
  );
}
