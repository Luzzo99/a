import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Linking from 'expo-linking';
import { useState } from 'react';
import { Platform } from 'react-native';
import { BellRing } from '@/components/icons';
import { useTranslation } from '@/i18n';
import { pushState, registerPush } from '@/services/push';
import { areExact, makeExact, syncReminders } from '@/services/reminders';
import { showError } from '@/stores/feedback';
import { Button } from './button';
import { Card } from './surface';
import { Text } from './text';

const read = async () => ({ state: await pushState(), exact: await areExact() });

/**
 * Whether this phone receives the notifications, and how to turn them on.
 * Next to the reminders it appears only when they would not ring.
 */
export function PushStatus({ forReminders = false }: { forReminders?: boolean }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const { data } = useQuery({ queryKey: ['push'], queryFn: read, staleTime: 0 });
  if (!data || data.state === 'on') return null;
  const { state, exact } = data;
  const silent = state === 'off' || state === 'blocked' || state === 'homeScreen';
  if (forReminders && !silent) return null;
  const approximate = state === 'reminders' && !exact;
  const change = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
      await syncReminders();
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
      void client.invalidateQueries({ queryKey: ['push'] });
    }
  };
  return (
    <Card>
      <Text variant="callout" tone="muted">
        {t(`notificationSettings.push.${state}`)}
        {forReminders && ` ${t('notificationSettings.silent')}`}
      </Text>
      {approximate && (
        <Text variant="callout" tone="muted">
          {t('notificationSettings.approximate')}
        </Text>
      )}
      {state === 'off' && (
        <Button
          small
          kind="primary"
          icon={BellRing}
          label={t('notificationSettings.turnOn')}
          busy={busy}
          onPress={() => void change(() => registerPush({ ask: true }))}
        />
      )}
      {approximate && (
        <Button
          small
          icon={BellRing}
          label={t('notificationSettings.makeExact')}
          busy={busy}
          onPress={() => void change(makeExact)}
        />
      )}
      {state === 'blocked' && Platform.OS !== 'web' && (
        <Button small label={t('voice.openSettings')} onPress={() => void Linking.openSettings()} />
      )}
    </Card>
  );
}
