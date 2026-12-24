import { ChevronRight, type LucideIcon } from '@/components/icons';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors, radius, space } from '@/theme';
import { Text } from './text';

export function Card({
  children,
  onPress,
  label,
  style,
}: {
  children: ReactNode;
  onPress?: () => void;
  label?: string;
  style?: StyleProp<ViewStyle>;
}) {
  if (!onPress) return <View style={[styles.card, style]}>{children}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.pressed, style]}
    >
      {children}
    </Pressable>
  );
}

/** A title with the group of rows it describes. */
export function Section({
  title,
  text,
  action,
  children,
  plain = false,
}: {
  title?: string;
  text?: string;
  action?: ReactNode;
  children: ReactNode;
  /** The children draw their own surface. */
  plain?: boolean;
}) {
  return (
    <View style={styles.section}>
      {title && (
        <View style={styles.sectionHead}>
          <Text variant="heading" role="heading" style={styles.grow}>
            {title}
          </Text>
          {action}
        </View>
      )}
      {text && (
        <Text variant="callout" tone="muted" style={styles.sectionText}>
          {text}
        </Text>
      )}
      {plain ? children : <View style={styles.group}>{children}</View>}
    </View>
  );
}

export function Row({
  title,
  subtitle,
  icon: Icon,
  leading,
  trailing,
  onPress,
  onLongPress,
  tone = 'text',
  lines = 2,
}: {
  title: string;
  subtitle?: string | null;
  icon?: LucideIcon;
  leading?: ReactNode;
  trailing?: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  tone?: 'text' | 'danger';
  lines?: number;
}) {
  const content = (
    <>
      {Icon && (
        <View style={styles.rowIcon}>
          <Icon size={20} color={tone === 'danger' ? colors.danger : colors.cyan} />
        </View>
      )}
      {leading}
      <View style={styles.grow}>
        <Text variant="callout" tone={tone} numberOfLines={lines} style={styles.rowTitle}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="caption" tone="muted" numberOfLines={lines}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {trailing}
      {onPress && trailing === undefined && <ChevronRight size={18} color={colors.faint} />}
    </>
  );
  if (!onPress && !onLongPress) return <View style={styles.row}>{content}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={subtitle ? `${title}. ${subtitle}` : title}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      {content}
    </Pressable>
  );
}

export function Divider() {
  return <View style={styles.divider} />;
}

export function Chip({
  label,
  selected = false,
  onPress,
  icon: Icon,
  tone = 'muted',
}: {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  icon?: LucideIcon;
  tone?: 'muted' | 'cyan' | 'success' | 'warning' | 'danger';
}) {
  const color = colors[selected ? 'cyan' : tone];
  const content = (
    <>
      {Icon && <Icon size={15} color={color} />}
      <Text variant="label" style={{ color }} numberOfLines={1}>
        {label}
      </Text>
    </>
  );
  if (!onPress) return <View style={styles.tag}>{content}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [styles.chip, selected && styles.chipOn, pressed && styles.pressed]}
    >
      {content}
    </Pressable>
  );
}

export function ProgressBar({ value, label }: { value: number; label: string }) {
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      style={styles.track}
    >
      <View style={[styles.fill, { width: `${percent}%` }, percent >= 90 && styles.fillHigh]} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    padding: space.lg,
    gap: space.md,
  },
  pressed: { backgroundColor: colors.pressed },
  section: { gap: space.md },
  sectionHead: { flexDirection: 'row', alignItems: 'center', minHeight: 28, gap: space.sm },
  sectionText: { marginTop: -space.xs },
  group: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    overflow: 'hidden',
  },
  grow: { flex: 1, minWidth: 0 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  rowTitle: { fontWeight: '500' },
  rowIcon: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accentSoft,
  },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginLeft: space.lg },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 38,
    paddingHorizontal: space.md + 2,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.lineStrong,
  },
  chipOn: { backgroundColor: colors.accentSoft, borderColor: colors.cyan },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.pressed, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3, backgroundColor: colors.cyan },
  fillHigh: { backgroundColor: colors.warning },
});
