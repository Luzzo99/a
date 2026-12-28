import { API, STANDALONE_ACCOUNT } from '@jarvis/types';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useAuthForm } from '@/hooks/use-auth-form';
import { deviceLocale, useTranslation } from '@/i18n';
import { deviceInfo, deviceTimezone } from '@/services/device';
import { publicApi, startSession } from '@/services/session';
import { colors } from '@/theme';
import { AddressChoice, type Title } from './address-choice';
import { AuthPage } from './auth-page';
import { Button } from './button';
import { Field } from './form';
import { Text } from './text';

/** Takes the place of the sign-in when the server lives inside the page: a name is enough. */
export function Welcome() {
  const { t } = useTranslation();
  const [displayName, setDisplayName] = useState('');
  const [address, setAddress] = useState<Title>('signore');
  const [looking, setLooking] = useState(true);
  const form = useAuthForm();

  // Whoever has already been here finds everything as it was.
  useEffect(() => {
    void publicApi
      .call(API.login, { body: { ...STANDALONE_ACCOUNT, device: deviceInfo() } })
      .then(startSession)
      .catch(() => setLooking(false));
  }, []);

  const start = () =>
    form.submit(displayName.trim().length > 0, async () => {
      const body = {
        ...STANDALONE_ACCOUNT,
        displayName,
        address,
        locale: deviceLocale(),
        timezone: deviceTimezone(),
        device: deviceInfo(),
      };
      await startSession(await publicApi.call(API.register, { body }));
    });

  if (looking) return <View style={{ flex: 1, backgroundColor: colors.background }} />;
  return (
    <AuthPage title={t('standalone.welcome')} text={t('standalone.welcomeText')} busy={form.busy}>
      <Field
        label={t('auth.name')}
        value={displayName}
        onChangeText={setDisplayName}
        error={form.nameError(displayName)}
        autoComplete="given-name"
        autoCapitalize="words"
        autoCorrect={false}
        maxLength={80}
        onSubmitEditing={() => void start()}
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
        label={t('standalone.start')}
        busy={form.busy}
        onPress={() => void start()}
      />
      <Text variant="caption" tone="faint" align="center">
        {t('standalone.kept')}
      </Text>
      <Text variant="caption" tone="faint" align="center">
        {t('standalone.limits')}
      </Text>
    </AuthPage>
  );
}
