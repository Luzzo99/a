import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Linking from 'expo-linking';
import { BellRing } from '@/components/icons';
import { useState } from 'react';
import { useTranslation } from '@/i18n';
import { pushState, registerPush } from '@/services/push';
import { showError } from '@/stores/feedback';
import { Button } from './button';
import { Card } from './surface';
import { Text } from './text';

/** Whether this phone receives the notifications, and how to turn them on. */
export function PushStatus() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const { data: state } = useQuery({ queryKey: ['push'], queryFn: pushState, staleTime: 0 });
  if (!state || state === 'on') return null;
  const turnOn = async () => {
    setBusy(true);
    try {
      client.setQueryData(['push'], await registerPush({ ask: true }));
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <Text variant="callout" tone="muted">
        {t(`notificationSettings.push.${state}`)}
      </Text>
      {state === 'off' && (
        <Button
          small
          kind="primary"
          icon={BellRing}
          label={t('notificationSettings.turnOn')}
          busy={busy}
          onPress={() => void turnOn()}
        />
      )}
      {state === 'blocked' && (
        <Button small label={t('voice.openSettings')} onPress={() => void Linking.openSettings()} />
      )}
    </Card>
  );
}
