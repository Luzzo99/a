import { API, type Notification } from '@jarvis/types';
import { useRouter } from 'expo-router';
import {
  AudioLines,
  Bell,
  BellOff,
  CheckCheck,
  Monitor,
  ShieldAlert,
  ShieldQuestion,
  Smartphone,
  Target,
  type LucideIcon,
} from '@/components/icons';
import { StyleSheet, View } from 'react-native';
import { Button, IconButton } from '@/components/button';
import { Empty, Loaded } from '@/components/feedback';
import { Header, Screen } from '@/components/screen';
import { Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { formatAgo } from '@/i18n/format';
import { hrefOf } from '@/services/links';
import { useAction, usePages } from '@/services/query';
import { colors, space } from '@/theme';

const ICONS: Record<Notification['kind'], LucideIcon> = {
  approval: ShieldQuestion,
  goal: Target,
  computer: Monitor,
  reminder: Bell,
  device_command: Smartphone,
  security: ShieldAlert,
  answer: AudioLines,
};

export default function Notifications() {
  const { t } = useTranslation();
  const router = useRouter();
  const notifications = usePages(API.listNotifications, { query: {} });
  const read = useAction(API.readNotifications, {
    refreshes: [API.listNotifications, API.getDashboard],
  });
  const open = (item: Notification) => {
    if (!item.readAt) read.mutate({ body: { id: item.id } });
    const href = hrefOf(item.data);
    if (href) router.push(href);
  };
  return (
    <Screen
      header={
        <Header
          title={t('notifications.title')}
          actions={
            <IconButton
              icon={CheckCheck}
              label={t('notifications.readAll')}
              disabled={notifications.items.every((item) => item.readAt)}
              onPress={() => read.mutate({ body: { id: null } })}
            />
          }
        />
      }
      onRefresh={() => void notifications.refetch()}
    >
      <Loaded query={notifications}>
        {() =>
          notifications.items.length === 0 ? (
            <Empty icon={BellOff} title={t('notifications.empty')} />
          ) : (
            <Section>
              {notifications.items.map((item, index) => (
                <View key={item.id}>
                  {index > 0 && <Divider />}
                  <Row
                    icon={ICONS[item.kind]}
                    title={item.title}
                    subtitle={item.body}
                    lines={4}
                    trailing={
                      <View style={styles.trailing}>
                        <Text variant="caption" tone="faint">
                          {formatAgo(item.createdAt)}
                        </Text>
                        {!item.readAt && <View style={styles.dot} />}
                      </View>
                    }
                    onPress={() => open(item)}
                  />
                </View>
              ))}
            </Section>
          )
        }
      </Loaded>
      {notifications.hasNextPage && (
        <Button
          small
          label={t('common.loadMore')}
          busy={notifications.isFetchingNextPage}
          onPress={() => void notifications.fetchNextPage()}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  trailing: { alignItems: 'flex-end', gap: space.sm },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.cyan },
});
