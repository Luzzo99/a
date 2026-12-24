import type { NotificationSettings } from '@jarvis/types';
import { View } from 'react-native';
import { TimePicker } from '@/components/date-picker';
import { Labelled, Toggle } from '@/components/form';
import { PushStatus } from '@/components/push-status';
import { Header, Screen } from '@/components/screen';
import { Divider, Section } from '@/components/surface';
import { useTranslation } from '@/i18n';
import { saveSettings, useSettings } from '@/services/settings';

const KINDS = ['approvals', 'goals', 'reminders', 'security'] as const;

export default function NotificationPage() {
  const { t } = useTranslation();
  const { notifications } = useSettings();
  const { quietHours } = notifications;
  const save = (change: Partial<NotificationSettings>) =>
    void saveSettings({ notifications: { ...notifications, ...change } });
  const saveHours = (change: Partial<NotificationSettings['quietHours']>) =>
    save({ quietHours: { ...quietHours, ...change } });
  return (
    <Screen header={<Header title={t('notificationSettings.title')} />}>
      <PushStatus />
      <Section title={t('notificationSettings.kinds')}>
        {KINDS.map((kind, index) => (
          <View key={kind}>
            {index > 0 && <Divider />}
            <Toggle
              title={t(`notificationSettings.${kind}`)}
              text={t(`notificationSettings.${kind}Text`)}
              value={notifications[kind]}
              onChange={(value) => save({ [kind]: value })}
            />
          </View>
        ))}
      </Section>
      <Section>
        <Toggle
          title={t('notificationSettings.quiet')}
          text={t('notificationSettings.quietText')}
          value={quietHours.enabled}
          onChange={(enabled) => saveHours({ enabled })}
        />
      </Section>
      {quietHours.enabled && (
        <>
          <Labelled label={t('notificationSettings.from')}>
            <TimePicker value={quietHours.start} onChange={(start) => saveHours({ start })} />
          </Labelled>
          <Labelled label={t('notificationSettings.to')}>
            <TimePicker value={quietHours.end} onChange={(end) => saveHours({ end })} />
          </Labelled>
        </>
      )}
    </Screen>
  );
}
