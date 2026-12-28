import { ChevronRight, Circle, CircleCheck, type LucideIcon } from '@/components/icons';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors, radius, space } from '@/theme';
import { Choice } from './button';
import { Corners } from './corners';
import { Text, useLargeText } from './text';

export function Card({
  children,
  onPress,
  style,
}: {
  children: ReactNode;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  if (!onPress) {
    return (
      <View style={[styles.card, style]}>
        {children}
        <Corners />
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.pressed, style]}
    >
      {children}
      <Corners />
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
          <View style={styles.sectionMark} />
          <Text variant="heading" role="heading" style={styles.shrink}>
            {title}
          </Text>
          <View style={styles.sectionLine} />
          {action}
        </View>
      )}
      {text && (
        <Text variant="callout" tone="muted" style={styles.sectionText}>
          {text}
        </Text>
      )}
      {plain ? (
        children
      ) : (
        <View style={styles.group}>
          {children}
          <Corners />
        </View>
      )}
    </View>
  );
}

export function Row({
  title,
  subtitle,
  icon: Icon,
  leading,
  trailing,
  control,
  onPress,
  onLongPress,
  tone = 'text',
  lines = 2,
  checked,
}: {
  title: string;
  subtitle?: string | null;
  icon?: LucideIcon;
  leading?: ReactNode;
  trailing?: ReactNode;
  /** A switch or a button of its own, which stays outside the part that opens the row. */
  control?: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  tone?: 'text' | 'danger';
  lines?: number;
  /** For one of several choices: whether it is the one in use. */
  checked?: boolean;
}) {
  const large = useLargeText();
  const most = large ? lines * 2 : lines;
  const Mark = checked ? CircleCheck : Circle;
  const content = (
    <>
      {Icon && (
        <View style={styles.rowIcon}>
          <Icon size={20} color={tone === 'danger' ? colors.danger : colors.cyan} />
        </View>
      )}
      {checked !== undefined && <Mark size={21} color={checked ? colors.cyan : colors.faint} />}
      {leading}
      <View style={styles.grow}>
        <Text variant="callout" tone={tone} numberOfLines={most} style={styles.rowTitle}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="caption" tone="muted" numberOfLines={most}>
            {subtitle}
          </Text>
        ) : null}
        {large && trailing}
      </View>
      {!large && trailing}
      {onPress && trailing === undefined && !control && checked === undefined && (
        <ChevronRight size={18} color={colors.faint} />
      )}
    </>
  );
  const row =
    !onPress && !onLongPress ? (
      <View style={[styles.row, control ? styles.grow : null]}>{content}</View>
    ) : checked !== undefined && onPress ? (
      <Choice
        accessibilityRole="radio"
        aria-checked={checked}
        onPress={onPress}
        style={({ pressed }) => [
          styles.row,
          control ? styles.grow : null,
          pressed && styles.pressed,
        ]}
      >
        {content}
      </Choice>
    ) : (
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        onLongPress={onLongPress}
        style={({ pressed }) => [
          styles.row,
          control ? styles.grow : null,
          pressed && styles.pressed,
        ]}
      >
        {content}
      </Pressable>
    );
  if (!control) return row;
  return (
    <View style={styles.withControl}>
      {row}
      {control}
    </View>
  );
}

/** An icon that says something no text beside it does. */
export function Sign({
  icon: Icon,
  label,
  color,
  size = 21,
}: {
  icon: LucideIcon;
  label: string;
  color: string;
  size?: number;
}) {
  return (
    <View role="img" aria-label={label}>
      <Icon size={size} color={color} />
    </View>
  );
}

export function Divider() {
  return <View style={styles.divider} />;
}

/** A small label or, with `onPress`, one of several choices. */
export function Chip({
  label,
  selected = false,
  multiple = false,
  onPress,
  icon: Icon,
  tone = 'muted',
}: {
  label: string;
  selected?: boolean;
  /** More than one can be chosen. */
  multiple?: boolean;
  onPress?: () => void;
  icon?: LucideIcon;
  tone?: 'muted' | 'cyan' | 'success' | 'warning' | 'danger';
}) {
  const color = colors[selected ? 'cyan' : tone];
  const content = (
    <>
      {Icon && <Icon size={15} color={color} />}
      <Text variant="label" style={[styles.shrink, { color }]} numberOfLines={2}>
        {label}
      </Text>
    </>
  );
  if (!onPress) return <View style={styles.tag}>{content}</View>;
  return (
    <Choice
      accessibilityRole={multiple ? 'checkbox' : 'radio'}
      aria-checked={selected}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [styles.chip, selected && styles.chipOn, pressed && styles.pressed]}
    >
      {content}
    </Choice>
  );
}

export function ProgressBar({
  value,
  label,
  limit = false,
}: {
  value: number;
  label: string;
  /** Reaching the end is not good news. */
  limit?: boolean;
}) {
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      style={styles.track}
    >
      <View
        style={[styles.fill, { width: `${percent}%` }, limit && percent >= 90 && styles.fillHigh]}
      />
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
  sectionMark: { width: 3, height: 14, borderRadius: 1, backgroundColor: colors.cyan },
  sectionLine: {
    flex: 1,
    minWidth: space.lg,
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.lineStrong,
  },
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
  withControl: { flexDirection: 'row', alignItems: 'center', paddingRight: space.lg },
  rowTitle: { fontWeight: '500' },
  rowIcon: {
    width: 36,
    height: 36,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accentSoft,
  },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginLeft: space.lg },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '100%',
    minHeight: 38,
    paddingHorizontal: space.md + 2,
    paddingVertical: space.xs,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.lineStrong,
  },
  chipOn: { backgroundColor: colors.accentSoft, borderColor: colors.cyan },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 1 },
  shrink: { flexShrink: 1 },
  track: { height: 4, borderRadius: 1, backgroundColor: colors.pressed, overflow: 'hidden' },
  fill: { height: 4, borderRadius: 1, backgroundColor: colors.cyan },
  fillHigh: { backgroundColor: colors.warning },
});
