import { isAppError } from '@jarvis/shared';
import { API, EmailSchema, SecondFactorCodeSchema } from '@jarvis/types';
import { Link } from 'expo-router';
import { Server } from '@/components/icons';
import { useRef, useState } from 'react';
import { StyleSheet, View, type TextInputInstance } from 'react-native';
import { AuthPage } from '@/components/auth-page';
import { Button } from '@/components/button';
import { Field } from '@/components/form';
import { Text } from '@/components/text';
import { Welcome } from '@/components/welcome';
import { useAuthForm } from '@/hooks/use-auth-form';
import { useTranslation } from '@/i18n';
import { useCapabilities, useStandalone } from '@/services/capabilities';
import { deviceInfo } from '@/services/device';
import { parseServerUrl, server } from '@/services/server';
import { publicApi, startSession, useSession } from '@/services/session';
import { prompt, showToast } from '@/stores/feedback';
import { space } from '@/theme';

export default function Login() {
  return useStandalone() ? <Welcome /> : <SignIn />;
}

function SignIn() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [address, setAddress] = useState(server.url);
  const expired = useSession((state) => state.expired);
  const passwordField = useRef<TextInputInstance>(null);
  /** Null until the server has said that the password is not enough. */
  const [code, setCode] = useState<string | null>(null);
  const form = useAuthForm();
  const { signUp = true, passwordReset = true } = useCapabilities() ?? {};

  const enter = async () => {
    const body = { email, password, device: deviceInfo(), ...(code && { code }) };
    try {
      await startSession(await publicApi.call(API.login, { body }));
    } catch (error) {
      if (!isAppError(error) || error.code !== 'second_factor_required') throw error;
      setCode('');
    }
  };
  const submit = () =>
    form.submit(EmailSchema.safeParse(email).success && password.length > 0, enter);
  const changeServer = async () => {
    const text = await prompt({
      title: t('auth.serverTitle'),
      message: t('auth.serverText'),
      action: t('common.save'),
      initial: server.url,
      inputMode: 'url',
    });
    if (text === null) return;
    const url = parseServerUrl(text);
    if (!url) return showToast(t('auth.serverInvalid'), { tone: 'error' });
    await server.save(url);
    setAddress(url);
  };

  if (code !== null) {
    const isWritten = SecondFactorCodeSchema.safeParse(code).success;
    return (
      <AuthPage title={t('auth.codeTitle')} text={t('auth.codeText')} busy={form.busy}>
        <Field
          key="code"
          label={t('auth.code')}
          value={code}
          onChangeText={setCode}
          exact
          autoFocus
          autoComplete="one-time-code"
          onSubmitEditing={() => isWritten && void submit()}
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
          disabled={!isWritten}
          busy={form.busy}
          onPress={() => void submit()}
        />
        <Button
          kind="ghost"
          label={t('common.back')}
          onPress={() => {
            form.clear();
            setCode(null);
          }}
        />
      </AuthPage>
    );
  }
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
        autoComplete="email"
        inputMode="email"
        next={passwordField}
      />
      <Field
        ref={passwordField}
        label={t('auth.password')}
        value={password}
        onChangeText={setPassword}
        error={form.passwordMissing(password)}
        secure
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
