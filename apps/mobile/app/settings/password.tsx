import { API, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@jarvis/types';
import { useState } from 'react';
import { Button } from '@/components/button';
import { Field } from '@/components/form';
import { Header, Screen, useBack } from '@/components/screen';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { describeError } from '@/services/errors';
import { useAction } from '@/services/query';
import { showToast } from '@/stores/feedback';

export default function ChangePassword() {
  const { t } = useTranslation();
  const goBack = useBack();
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const change = useAction(API.changePassword, {
    refreshes: [API.listSessions],
    silent: true,
    onSuccess: () => {
      showToast(t('security.passwordChanged'), { tone: 'success' });
      goBack();
    },
  });
  const short = newPassword.length > 0 && newPassword.length < PASSWORD_MIN_LENGTH;
  return (
    <Screen
      form
      header={<Header back="close" title={t('security.changePassword')} />}
      footer={
        <Button
          kind="primary"
          label={t('common.save')}
          disabled={!currentPassword || newPassword.length < PASSWORD_MIN_LENGTH}
          busy={change.isPending}
          onPress={() => change.mutate({ body: { currentPassword, newPassword } })}
        />
      }
    >
      <Text tone="muted">{t('security.changeText')}</Text>
      <Field
        label={t('security.currentPassword')}
        value={currentPassword}
        onChangeText={setCurrent}
        secure
        autoComplete="current-password"
        textContentType="password"
        maxLength={PASSWORD_MAX_LENGTH}
        autoFocus
      />
      <Field
        label={t('auth.newPassword')}
        hint={t('auth.passwordHint', { count: PASSWORD_MIN_LENGTH })}
        error={short ? t('auth.passwordShort', { count: PASSWORD_MIN_LENGTH }) : null}
        value={newPassword}
        onChangeText={setNew}
        secure
        autoComplete="new-password"
        textContentType="newPassword"
        maxLength={PASSWORD_MAX_LENGTH}
      />
      {change.error ? (
        <Text tone="danger" role="alert">
          {describeError(change.error)}
        </Text>
      ) : null}
    </Screen>
  );
}
