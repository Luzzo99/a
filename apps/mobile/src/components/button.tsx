import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import type { LucideIcon } from '@/components/icons';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { colors, radius, space, typography } from '@/theme';
import { FIXED_ROOM, Text } from './text';

export function tap(): void {
  if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
}

/**
 * Something to choose or to tick, rather than a button: in browsers only buttons answer the space
 * bar by themselves.
 */
export function Choice({
  onPress,
  ...props
}: Omit<PressableProps, 'onPress' | 'accessibilityRole'> & {
  accessibilityRole: 'radio' | 'checkbox' | 'tab';
  onPress: () => void;
}) {
  const choose = () => {
    tap();
    onPress();
  };
  const onKeyDown = (event: { nativeEvent: { key: string }; preventDefault: () => void }) => {
    if (event.nativeEvent.key !== ' ') return;
    // It would also scroll the page.
    event.preventDefault();
    choose();
  };
  return (
    <Pressable {...props} {...(Platform.OS === 'web' ? { onKeyDown } : null)} onPress={choose} />
  );
}

type Kind = 'primary' | 'secondary' | 'ghost' | 'danger';
const TONES = { primary: 'onAccent', secondary: 'text', ghost: 'cyan', danger: 'danger' } as const;

export function Button({
  label,
  onPress,
  kind = 'secondary',
  icon: Icon,
  busy = false,
  disabled = false,
  small = false,
  style,
  ...props
}: Omit<PressableProps, 'style' | 'children' | 'onPress'> & {
  label: string;
  onPress: () => void;
  kind?: Kind;
  icon?: LucideIcon;
  busy?: boolean;
  disabled?: boolean;
  small?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const color = colors[TONES[kind]];
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      aria-disabled={off}
      aria-busy={busy}
      disabled={off}
      {...props}
      onPress={() => {
        tap();
        onPress();
      }}
      style={({ pressed }) => [
        styles.button,
        small && styles.small,
        kind === 'secondary' && styles.secondary,
        kind === 'danger' && styles.danger,
        pressed && styles.pressed,
        off && styles.off,
        style,
      ]}
    >
      {kind === 'primary' && (
        <LinearGradient
          colors={['#86EEFF', '#2FB4F4']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      )}
      {busy ? (
        <ActivityIndicator size="small" color={color} />
      ) : (
        <View style={styles.content}>
          {Icon && <Icon size={small ? 16 : 19} color={color} />}
          <Text
            variant="label"
            align="center"
            numberOfLines={3}
            maxFontSizeMultiplier={1.5}
            style={[styles.words, { color }, !small && styles.label]}
          >
            {label}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

const stay = (event: { preventDefault: () => void }) => event.preventDefault();

export function IconButton({
  icon: Icon,
  label,
  onPress,
  size = 22,
  color = colors.text,
  filled = false,
  disabled = false,
  badge,
  keepsFocus = false,
  style,
}: {
  icon: LucideIcon;
  /** Read by screen readers. */
  label: string;
  onPress: () => void;
  size?: number;
  color?: string;
  filled?: boolean;
  disabled?: boolean;
  badge?: number;
  /** For a button inside a field, which in browsers would lose its place and its keyboard. */
  keepsFocus?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      aria-disabled={disabled}
      disabled={disabled}
      hitSlop={6}
      {...(keepsFocus && Platform.OS === 'web' ? { onMouseDown: stay } : null)}
      onPress={() => {
        tap();
        onPress();
      }}
      style={({ pressed }) => [
        styles.icon,
        filled && styles.filled,
        pressed && styles.pressed,
        disabled && styles.off,
        style,
      ]}
    >
      <Icon size={size} color={color} />
      {badge ? (
        <View style={styles.badge}>
          <Text maxFontSizeMultiplier={FIXED_ROOM} style={styles.badgeText}>
            {badge > 99 ? '99+' : badge}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 50,
    paddingHorizontal: space.xl,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  small: { minHeight: 40, paddingHorizontal: space.lg },
  secondary: {
    backgroundColor: colors.raised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.lineStrong,
  },
  danger: { backgroundColor: colors.dangerSoft },
  pressed: { opacity: 0.7 },
  off: { opacity: 0.45 },
  content: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  words: { flexShrink: 1, paddingVertical: space.xs },
  label: { ...typography.heading, fontWeight: undefined },
  icon: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filled: { backgroundColor: colors.raised },
  badge: {
    position: 'absolute',
    top: 3,
    right: 1,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.cyan,
  },
  badgeText: { fontSize: 11, lineHeight: 14, fontWeight: '700', color: colors.onAccent },
});
