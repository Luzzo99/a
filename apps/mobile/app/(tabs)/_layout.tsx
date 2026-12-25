import { LinearGradient } from 'expo-linear-gradient';
import { Tabs, type BottomTabBarProps } from 'expo-router/js-tabs';
import { useIsFocused, useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { House, LayoutGrid, ListChecks, MessagesSquare, type LucideIcon } from '@/components/icons';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Choice, tap } from '@/components/button';
import { Nucleus } from '@/components/nucleus';
import { FIXED_ROOM, Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { colors, radius, space } from '@/theme';

const TABS = {
  index: { icon: House, label: 'tabs.home' },
  chats: { icon: MessagesSquare, label: 'tabs.chats' },
  activity: { icon: ListChecks, label: 'tabs.activity' },
  more: { icon: LayoutGrid, label: 'tabs.more' },
} as const satisfies Record<string, { icon: LucideIcon; label: string }>;

export default function TabsLayout() {
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.background } }}
      screenLayout={({ children }) =>
        Platform.OS === 'web' ? <BrowserPage>{children}</BrowserPage> : children
      }
    >
      {Object.keys(TABS).map((name) => (
        <Tabs.Screen key={name} name={name} />
      ))}
    </Tabs>
  );
}

/**
 * A browser would leave the other pages behind the one that is shown, within reach of the keyboard and
 * of who has the screen read aloud.
 */
function BrowserPage({ children }: { children: ReactNode }) {
  return <View style={useIsFocused() ? styles.page : styles.away}>{children}</View>;
}

function TabBar({ state, emitter, navigateToTab }: BottomTabBarProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const pages = state.routes.map((route, index) => {
    const tab = TABS[route.name as keyof typeof TABS];
    const selected = state.index === index;
    const color = selected ? colors.cyan : colors.faint;
    return (
      <Choice
        key={route.key}
        accessibilityRole="tab"
        aria-selected={selected}
        onPress={() => {
          const event = emitter.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
          });
          if (!selected && !event.defaultPrevented) navigateToTab(route.key);
        }}
        style={styles.tab}
      >
        <tab.icon size={22} color={color} strokeWidth={selected ? 2.2 : 1.8} />
        <Text maxFontSizeMultiplier={FIXED_ROOM} style={[styles.label, { color }]}>
          {t(tab.label)}
        </Text>
      </Choice>
    );
  });
  // The nucleus sits in the middle: one touch from anywhere starts a conversation.
  pages.splice(2, 0, <View key="nucleus" style={styles.gap} />);
  return (
    <View style={[styles.area, { paddingBottom: Math.max(insets.bottom, space.md) }]}>
      <LinearGradient
        colors={['rgba(5, 9, 20, 0)', colors.background]}
        locations={[0, 0.6]}
        style={[StyleSheet.absoluteFill, styles.shade]}
      />
      <View style={styles.bar}>
        <View accessibilityRole="tablist" style={styles.pages}>
          {pages}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('nucleus.talk')}
          onPress={() => {
            tap();
            router.push('/voice');
          }}
          style={({ pressed }) => [styles.nucleus, pressed && { opacity: 0.75 }]}
        >
          <Nucleus size={74} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  away: { display: 'none' },
  area: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    paddingHorizontal: space.lg,
    paddingTop: space.xl,
    pointerEvents: 'box-none',
  },
  // On Android it is a view of its own, which would keep the touches meant for the page.
  shade: { pointerEvents: 'none' },
  bar: {
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    maxWidth: 460,
    height: 66,
    borderRadius: radius.xl,
    backgroundColor: '#0D1528',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.lineStrong,
    boxShadow: '0px 12px 32px rgba(0, 0, 0, 0.5)',
  },
  tab: { flex: 1, height: 66, alignItems: 'center', justifyContent: 'center', gap: 3 },
  label: { fontSize: 11, lineHeight: 14, fontWeight: '600' },
  pages: { flexDirection: 'row', width: '100%' },
  gap: { width: 74 },
  nucleus: { position: 'absolute', width: 74, height: 74 },
});
