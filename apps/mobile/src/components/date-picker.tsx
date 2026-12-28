import { CalendarDays, ChevronLeft, ChevronRight, Clock, Minus, Plus } from '@/components/icons';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, View, type AccessibilityActionEvent } from 'react-native';
import { i18n, useTranslation } from '@/i18n';
import { dayOf } from '@/i18n/format';
import { weekdayName } from '@/services/schedule';
import { colors, radius, space } from '@/theme';
import { Choice, IconButton } from './button';
import { FIXED_ROOM, Text } from './text';

const pad = (value: number) => String(value).padStart(2, '0');
/** Monday first. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];

/** Two of them on the same page need a name each. */
interface PickerProps {
  value: string;
  onChange: (value: string) => void;
  label?: string;
}

/** A day, which opens the month it can be chosen from. */
export function DayPicker({ value, onChange, label }: PickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.box}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label ?? t('dates.day')}: ${nameOf(value)}`}
        aria-expanded={open}
        onPress={() => setOpen(!open)}
        style={styles.value}
      >
        <CalendarDays size={19} color={colors.cyan} />
        <Text variant="callout" style={styles.shrink}>
          {nameOf(value)}
        </Text>
      </Pressable>
      {open && (
        <View style={styles.under}>
          <Month
            value={value}
            onChange={(day) => {
              onChange(day);
              setOpen(false);
            }}
          />
        </View>
      )}
    </View>
  );
}

const nameOf = (day: string) =>
  new Intl.DateTimeFormat(i18n.language, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));

/** The days of a month, starting from the one of the value. They are texts, free of time zones. */
export function Month({ value, onChange }: Omit<PickerProps, 'label'>) {
  const { t } = useTranslation();
  const [month, setMonth] = useState(value.slice(0, 7));
  const [year = 0, index = 1] = month.split('-').map(Number);
  const first = new Date(Date.UTC(year, index - 1, 1));
  const count = new Date(Date.UTC(year, index, 0)).getUTCDate();
  const blanks = (first.getUTCDay() + 6) % 7;
  const today = dayOf(new Date());
  const move = (step: number) =>
    setMonth(new Date(Date.UTC(year, index - 1 + step, 1)).toISOString().slice(0, 7));
  return (
    <View style={styles.calendar}>
      <View style={styles.month}>
        <IconButton icon={ChevronLeft} label={t('dates.previousMonth')} onPress={() => move(-1)} />
        <Text variant="heading" align="center" style={styles.grow}>
          {new Intl.DateTimeFormat(i18n.language, {
            month: 'long',
            year: 'numeric',
            timeZone: 'UTC',
          }).format(first)}
        </Text>
        <IconButton icon={ChevronRight} label={t('dates.nextMonth')} onPress={() => move(1)} />
      </View>
      <View style={styles.days}>
        {WEEK.map((day) => (
          <Text
            key={day}
            variant="caption"
            tone="faint"
            align="center"
            maxFontSizeMultiplier={FIXED_ROOM}
            style={styles.cell}
          >
            {weekdayName(day, 'short')}
          </Text>
        ))}
        {Array.from({ length: blanks }, (_, blank) => (
          <View key={`blank-${blank}`} style={styles.cell} />
        ))}
        {Array.from({ length: count }, (_, offset) => {
          const day = `${month}-${pad(offset + 1)}`;
          const selected = day === value;
          return (
            <Choice
              key={day}
              accessibilityRole="radio"
              accessibilityLabel={nameOf(day)}
              aria-checked={selected}
              onPress={() => onChange(day)}
              style={styles.cell}
            >
              <View style={[styles.day, selected && styles.selected]}>
                <Text
                  variant="callout"
                  tone={selected ? 'onAccent' : day === today ? 'cyan' : 'text'}
                  maxFontSizeMultiplier={FIXED_ROOM}
                >
                  {offset + 1}
                </Text>
              </View>
            </Choice>
          );
        })}
      </View>
    </View>
  );
}

/** Hours and minutes, five minutes at a time. */
export function TimePicker({ value, onChange, label }: PickerProps) {
  const { t } = useTranslation();
  const named = (part: string) => (label ? `${label}, ${part}` : part);
  const [hour = 0, minute = 0] = value.split(':').map(Number);
  const change = (hours: number, minutes: number) => {
    const total = (((hours * 60 + minutes) % 1440) + 1440) % 1440;
    onChange(`${pad(Math.floor(total / 60))}:${pad(total % 60)}`);
  };
  // From a time such as 9:07 the steps go back to the multiples of five.
  const up = minute + 5 - (minute % 5);
  const down = minute % 5 === 0 ? minute - 5 : minute - (minute % 5);
  return (
    <View style={[styles.box, styles.time]}>
      <Clock size={19} color={colors.cyan} />
      <Stepper
        label={named(t('dates.hour'))}
        value={pad(hour)}
        onLess={() => change(hour - 1, minute)}
        onMore={() => change(hour + 1, minute)}
      />
      <Text variant="title">:</Text>
      <Stepper
        label={named(t('dates.minutes'))}
        value={pad(minute)}
        onLess={() => change(hour, down)}
        onMore={() => change(hour, up)}
      />
    </View>
  );
}

function Stepper({
  label,
  value,
  onLess,
  onMore,
}: {
  label: string;
  value: string;
  onLess: () => void;
  onMore: () => void;
}) {
  // Screen readers on phones change the value with a swipe; in browsers they use the two buttons.
  const group = { role: 'group', 'aria-label': `${label}: ${value}` } as const;
  const adjustable = {
    accessible: true,
    accessibilityRole: 'adjustable',
    accessibilityLabel: label,
    'aria-valuetext': value,
    accessibilityActions: [{ name: 'increment' }, { name: 'decrement' }],
    onAccessibilityAction: ({ nativeEvent }: AccessibilityActionEvent) =>
      nativeEvent.actionName === 'increment' ? onMore() : onLess(),
  } as const;
  return (
    <View style={styles.stepper} {...(Platform.OS === 'web' ? group : adjustable)}>
      <IconButton
        icon={Minus}
        size={17}
        label={`${label} −`}
        color={colors.muted}
        onPress={onLess}
      />
      <Text variant="title" align="center" maxFontSizeMultiplier={FIXED_ROOM} style={styles.figure}>
        {value}
      </Text>
      <IconButton
        icon={Plus}
        size={17}
        label={`${label} +`}
        color={colors.muted}
        onPress={onMore}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1 },
  shrink: { flexShrink: 1 },
  box: {
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  value: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 52,
    paddingHorizontal: space.lg,
  },
  under: { borderTopWidth: 1, borderTopColor: colors.line },
  calendar: { padding: space.sm },
  month: { flexDirection: 'row', alignItems: 'center' },
  days: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: `${100 / 7}%`, minHeight: 42, alignItems: 'center', justifyContent: 'center' },
  day: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  selected: { backgroundColor: colors.cyan },
  time: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 56,
    paddingHorizontal: space.lg,
  },
  stepper: { flexDirection: 'row', alignItems: 'center' },
  figure: { minWidth: 34, fontVariant: ['tabular-nums'] },
});
