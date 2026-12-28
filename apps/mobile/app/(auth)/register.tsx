import { API, EmailSchema, PASSWORD_MIN_LENGTH } from '@jarvis/types';
import { Link } from 'expo-router';
import { useRef, useState } from 'react';
import { View, type TextInputInstance } from 'react-native';
import { AddressChoice, type Title } from '@/components/address-choice';
import { AuthPage } from '@/components/auth-page';
import { Button } from '@/components/button';
import { Field } from '@/components/form';
import { OperatorPages } from '@/components/operator';
import { Text } from '@/components/text';
import { useAuthForm } from '@/hooks/use-auth-form';
import { deviceLocale, useTranslation } from '@/i18n';
import { deviceInfo, deviceTimezone } from '@/services/device';
import { publicApi, startSession } from '@/services/session';

export default function Register() {
  const { t } = useTranslation();
  const [displayName, setDisplayName] = useState('');
  const [address, setAddress] = useState<Title>('signore');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const emailField = useRef<TextInputInstance>(null);
  const passwordField = useRef<TextInputInstance>(null);
  const form = useAuthForm();
  const valid =
    displayName.trim().length > 0 &&
    EmailSchema.safeParse(email).success &&
    password.length >= PASSWORD_MIN_LENGTH;

  const submit = () =>
    form.submit(valid, async () => {
      const body = {
        displayName,
        address,
        email,
        password,
        locale: deviceLocale(),
        timezone: deviceTimezone(),
        device: deviceInfo(),
      };
      await startSession(await publicApi.call(API.register, { body }));
    });

  return (
    <AuthPage title={t('auth.signUp')} text={t('auth.tagline')} busy={form.busy}>
      <Field
        label={t('auth.name')}
        value={displayName}
        onChangeText={setDisplayName}
        error={form.nameError(displayName)}
        autoComplete="given-name"
        autoCapitalize="words"
        autoCorrect={false}
        maxLength={80}
        next={emailField}
      />
      <Field
        ref={emailField}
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
        hint={t('auth.passwordHint', { count: PASSWORD_MIN_LENGTH })}
        value={password}
        onChangeText={setPassword}
        error={form.passwordError(password)}
        secure
        autoComplete="new-password"
        onSubmitEditing={() => void submit()}
        returnKeyType="go"
      />
      <AddressChoice value={address} onChange={setAddress} />
      {form.error && (
        <Text variant="callout" tone="danger" role="alert">
          {form.error}
        </Text>
      )}
      <Button
        kind="primary"
        label={t('auth.signUp')}
        busy={form.busy}
        onPress={() => void submit()}
      />
      <OperatorPages />
      <View style={{ alignItems: 'center' }}>
        <Link href="/login" replace>
          <Text variant="callout" tone="muted">
            {t('auth.haveAccount')}{' '}
            <Text variant="callout" tone="cyan">
              {t('auth.signIn')}
            </Text>
          </Text>
        </Link>
      </View>
    </AuthPage>
  );
}
