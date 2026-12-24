import { API, EmailSchema } from '@jarvis/types';
import { Link } from 'expo-router';
import { Server } from '@/components/icons';
import { useRef, useState } from 'react';
import { StyleSheet, View, type TextInputInstance } from 'react-native';
import { AuthPage } from '@/components/auth-page';
import { Button } from '@/components/button';
import { Field } from '@/components/form';
import { Text } from '@/components/text';
import { useAuthForm } from '@/hooks/use-auth-form';
import { useTranslation } from '@/i18n';
import { useCapabilities } from '@/services/capabilities';
import { deviceInfo } from '@/services/device';
import { parseServerUrl, server } from '@/services/server';
import { publicApi, startSession, useSession } from '@/services/session';
import { prompt, showToast } from '@/stores/feedback';
import { space } from '@/theme';

export default function Login() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [address, setAddress] = useState(server.url);
  const expired = useSession((state) => state.expired);
  const passwordField = useRef<TextInputInstance>(null);
  const form = useAuthForm();
  const { signUp = true, passwordReset = true } = useCapabilities() ?? {};

  const submit = () =>
    form.submit(EmailSchema.safeParse(email).success && password.length > 0, async () => {
      const body = { email, password, device: deviceInfo() };
      await startSession(await publicApi.call(API.login, { body }));
    });
  const changeServer = async () => {
    const text = await prompt({
      title: t('auth.serverTitle'),
      message: t('auth.serverText'),
      action: t('common.save'),
      initial: server.url,
    });
    if (text === null) return;
    const url = parseServerUrl(text);
    if (!url) return showToast(t('auth.serverInvalid'), { tone: 'error' });
    await server.save(url);
    setAddress(url);
  };

  return (
    <AuthPage
      title={t('auth.signIn')}
      text={expired ? t('auth.expired') : t('auth.tagline')}
      busy={form.busy}
    >
      <Field
        label={t('auth.email')}
        value={email}
        onChangeText={setEmail}
        error={form.emailError(email)}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        inputMode="email"
        next={passwordField}
      />
      <Field
        ref={passwordField}
        label={t('auth.password')}
        value={password}
        onChangeText={setPassword}
        secure
        autoCapitalize="none"
        autoComplete="current-password"
        onSubmitEditing={() => void submit()}
        returnKeyType="go"
      />
      {form.error && (
        <Text variant="callout" tone="danger" role="alert">
          {form.error}
        </Text>
      )}
      <Button
        kind="primary"
        label={t('auth.signIn')}
        busy={form.busy}
        onPress={() => void submit()}
      />
      <View style={styles.links}>
        {signUp && (
          <Link href="/register" replace>
            <Text variant="callout" tone="muted">
              {t('auth.noAccount')}{' '}
              <Text variant="callout" tone="cyan">
                {t('auth.signUp')}
              </Text>
            </Text>
          </Link>
        )}
        {passwordReset && (
          <Link href="/forgot-password">
            <Text variant="callout" tone="cyan">
              {t('auth.forgot')}
            </Text>
          </Link>
        )}
      </View>
      {server.editable && (
        <Button
          kind="ghost"
          small
          icon={Server}
          label={address.replace(/^https?:\/\//, '')}
          accessibilityLabel={`${t('auth.server')}: ${address}`}
          onPress={() => void changeServer()}
        />
      )}
    </AuthPage>
  );
}

const styles = StyleSheet.create({
  links: { alignItems: 'center', gap: space.lg, paddingVertical: space.sm },
});
