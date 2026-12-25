import { API } from '@jarvis/types';
import { useRouter } from 'expo-router';
import { Bell, Info, SlidersHorizontal } from '@/components/icons';
import { useState } from 'react';
import { Pressable, RefreshControl, StyleSheet, View, useWindowDimensions } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, IconButton, tap } from '@/components/button';
import { Composer, UNDER_TEXT } from '@/components/composer';
import { Loaded } from '@/components/feedback';
import { Nucleus } from '@/components/nucleus';
import { Text, useLargeText } from '@/components/text';
import { Widget } from '@/components/widgets';
import { useTranslation } from '@/i18n';
import { dayOf } from '@/i18n/format';
import { useCapabilities } from '@/services/capabilities';
import { startConversation } from '@/services/conversations';
import { refresh, useApi } from '@/services/query';
import { useSession } from '@/services/session';
import { useSettings } from '@/services/settings';
import { showError } from '@/stores/feedback';
import { MAX_WIDTH, colors, radius, space } from '@/theme';

function greetingKey(timezone: string | undefined) {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { hour: '2-digit', timeZone: timezone }).format(new Date()),
  );
  if (hour >= 5 && hour < 13) return 'home.morning' as const;
  return hour >= 13 && hour < 18 ? ('home.afternoon' as const) : ('home.evening' as const);
}

export default function Home() {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const large = useLargeText();
  const user = useSession((state) => state.user);
  const settings = useSettings();
  const capabilities = useCapabilities();
  const dashboard = useApi(API.getDashboard);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [pulling, setPulling] = useState(false);
  const scroll = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((event) => {
    scroll.set(event.contentOffset.y);
  });
  const size = Math.min(window.width * 0.86, window.height * 0.4, 380);
  // The nucleus moves away more slowly than the page, and fades behind it.
  const receding = useAnimatedStyle(() => ({
    opacity: interpolate(scroll.get(), [0, size], [1, 0.15], Extrapolation.CLAMP),
    transform: [
      { translateY: interpolate(scroll.get(), [0, size], [0, size * 0.4], Extrapolation.CLAMP) },
      { scale: interpolate(scroll.get(), [0, size], [1, 0.8], Extrapolation.CLAMP) },
    ],
  }));

  const ask = async (message: string) => {
    setBusy(true);
    try {
      await startConversation(message);
      setText('');
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  };
  const unread = dashboard.data?.unreadNotifications ?? 0;
  const name = user?.displayName.split(' ')[0] ?? '';
  return (
    <View style={styles.page}>
      <KeyboardAwareScrollView
        bottomOffset={UNDER_TEXT}
        onScroll={onScroll}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + space.xs, paddingBottom: insets.bottom + 120 },
        ]}
        refreshControl={
          <RefreshControl
            tintColor={colors.cyan}
            refreshing={pulling}
            onRefresh={() => {
              setPulling(true);
              void dashboard.refetch().finally(() => setPulling(false));
            }}
          />
        }
      >
        <View style={styles.top}>
          <Text
            variant="heading"
            style={styles.grow}
            numberOfLines={large ? 3 : 2}
            key={dayOf(new Date())}
          >
            {t(greetingKey(user?.timezone), { name })}
          </Text>
          <IconButton
            icon={Bell}
            badge={unread}
            label={
              unread ? t('home.notificationsUnread', { count: unread }) : t('home.notifications')
            }
            onPress={() => router.push('/notifications')}
          />
        </View>
        <Animated.View style={[styles.nucleus, receding]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('nucleus.talk')}
            onPress={() => {
              tap();
              router.push('/voice');
            }}
            style={{ marginVertical: -size * 0.06 }}
          >
            <Nucleus size={size} mood={busy ? 'thinking' : 'idle'} />
          </Pressable>
          {capabilities?.voiceRealtime && (
            <Text variant="caption" tone="faint">
              {t('home.talk')}
            </Text>
          )}
        </Animated.View>
        <Composer
          text={text}
          onChangeText={setText}
          placeholder={t('home.ask')}
          running={busy}
          onSend={(message) => void ask(message)}
        />
        {capabilities?.ai === 'demo' && (
          <View style={styles.demo}>
            <Info size={18} color={colors.warning} />
            <Text variant="caption" tone="muted" style={styles.grow}>
              {t('home.demo')}
            </Text>
          </View>
        )}
        <Loaded query={dashboard}>
          {(data) => (
            <View style={styles.widgets}>
              {settings.dashboard
                .filter((widget) => widget.visible)
                .map((widget) => (
                  <Widget key={widget.id} id={widget.id} data={data} />
                ))}
              <Button
                small
                kind="ghost"
                icon={SlidersHorizontal}
                label={t('home.customize')}
                onPress={() => {
                  refresh(API.getSettings);
                  router.push('/settings/dashboard');
                }}
              />
            </View>
          )}
        </Loaded>
      </KeyboardAwareScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  content: {
    width: '100%',
    maxWidth: MAX_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: space.lg + 2,
    gap: space.lg,
  },
  grow: { flex: 1, minWidth: 0 },
  top: { flexDirection: 'row', alignItems: 'center', minHeight: 48 },
  nucleus: { alignItems: 'center', gap: space.xs },
  demo: {
    flexDirection: 'row',
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.warningSoft,
  },
  widgets: { gap: space.xl, marginTop: space.sm },
});
