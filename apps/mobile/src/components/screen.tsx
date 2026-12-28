import { useRouter } from 'expo-router';
import { ChevronLeft, X } from '@/components/icons';
import { useState, type ReactNode } from 'react';
import {
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  type ScrollViewProps,
} from 'react-native';
import { KeyboardAwareScrollView, KeyboardStickyView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from '@/i18n';
import { MAX_WIDTH, PAGE_MARGIN, colors, space } from '@/theme';
import { IconButton } from './button';
import { useUnderCaret } from './form';
import { Text, useLargeText } from './text';

/** Goes back, or home when the screen was opened from a link. */
export function useBack(): () => void {
  const router = useRouter();
  return () => (router.canGoBack() ? router.back() : router.replace('/'));
}

export function Header({
  title,
  subtitle,
  back = 'arrow',
  onBack,
  actions,
  children,
}: {
  title?: string;
  subtitle?: string | null;
  back?: 'arrow' | 'close' | 'none';
  /** Instead of going to the previous screen. */
  onBack?: () => void;
  actions?: ReactNode;
  /** Takes the place of the title. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const goBack = useBack();
  const large = useLargeText();
  return (
    <View style={[styles.header, { paddingTop: insets.top + space.xs }]}>
      <View style={styles.headerContent}>
        {back !== 'none' && (
          <IconButton
            icon={back === 'close' ? X : ChevronLeft}
            label={t(back === 'close' ? 'common.close' : 'common.back')}
            onPress={onBack ?? goBack}
            size={25}
          />
        )}
        {children ?? (
          <View style={[styles.titles, back === 'none' && styles.titlesAlone]}>
            <Text
              variant={back === 'none' ? 'title' : 'heading'}
              role="heading"
              numberOfLines={large ? 2 : 1}
              maxFontSizeMultiplier={1.5}
            >
              {title}
            </Text>
            {subtitle ? (
              <Text variant="caption" tone="muted" numberOfLines={large ? 2 : 1}>
                {subtitle}
              </Text>
            ) : null}
          </View>
        )}
        {actions}
      </View>
    </View>
  );
}

/** A page that scrolls, keeps the field being edited above the keyboard and can be refreshed. */
export function Screen({
  header,
  footer,
  children,
  onRefresh,
  refreshing = false,
  form = false,
  reading = false,
  tabs = false,
  contentStyle,
}: {
  header?: ReactNode;
  /** Stays at the bottom, for the main action. In a form it goes above the keyboard with the fields. */
  footer?: ReactNode;
  children: ReactNode;
  onRefresh?: () => void;
  refreshing?: boolean;
  form?: boolean;
  /** There is nothing to press in it: in a browser the keyboard has to reach it, to scroll it. */
  reading?: boolean;
  /** Leaves room for the tab bar. */
  tabs?: boolean;
  contentStyle?: ScrollViewProps['contentContainerStyle'];
}) {
  const insets = useSafeAreaInsets();
  const underCaret = useUnderCaret();
  const [footerHeight, setFooterHeight] = useState(0);
  const underFooter = Math.max(insets.bottom, space.lg);
  /** Above the keyboard there is no edge of the screen to stay away from. */
  const spared = underFooter - space.md;
  const page: ScrollViewProps = {
    keyboardShouldPersistTaps: 'handled',
    ...(reading && Platform.OS === 'web' ? { tabIndex: 0 } : {}),
    contentContainerStyle: [
      styles.content,
      { paddingBottom: insets.bottom + (tabs ? 110 : space.xxl) },
      contentStyle,
    ],
    refreshControl: onRefresh && (
      <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.cyan} />
    ),
    children,
  };
  return (
    <View style={styles.screen}>
      {header}
      {form ? (
        <KeyboardAwareScrollView
          bottomOffset={underCaret + Math.max(footerHeight - spared, 0)}
          {...page}
        />
      ) : (
        <ScrollView {...page} />
      )}
      {footer && (
        <KeyboardStickyView
          enabled={form}
          offset={{ opened: spared }}
          onLayout={(event) => setFooterHeight(event.nativeEvent.layout.height)}
          style={[styles.footer, { paddingBottom: underFooter }]}
        >
          {footer}
        </KeyboardStickyView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { backgroundColor: colors.background, zIndex: 1 },
  headerContent: {
    minHeight: 52,
    width: '100%',
    maxWidth: MAX_WIDTH,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.sm,
  },
  titles: { flex: 1, minWidth: 0, paddingHorizontal: space.xs },
  titlesAlone: { paddingHorizontal: space.md },
  content: {
    width: '100%',
    maxWidth: MAX_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: PAGE_MARGIN,
    paddingTop: space.sm,
    gap: space.xl,
  },
  footer: {
    width: '100%',
    maxWidth: MAX_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: PAGE_MARGIN,
    paddingTop: space.md,
    backgroundColor: colors.background,
  },
});
