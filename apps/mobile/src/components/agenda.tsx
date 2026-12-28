import { API } from '@jarvis/types';
import { useRouter } from 'expo-router';
import {
  Bell,
  CalendarDays,
  ListChecks,
  Smartphone,
  Sparkles,
  Target,
  Volume2,
  VolumeX,
} from '@/components/icons';
import { Fragment, useState } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTranslation } from '@/i18n';
import { dayOf, formatLongDay, formatTime } from '@/i18n/format';
import { isOver, type DayItem } from '@/services/agenda';
import { useCapabilities } from '@/services/capabilities';
import { startConversation } from '@/services/conversations';
import { openLink } from '@/services/links';
import { useApi } from '@/services/query';
import { useSettings } from '@/services/settings';
import { speak, stopSpeaking, useSpeech } from '@/services/speech';
import { showError } from '@/stores/feedback';
import { colors, radius, space } from '@/theme';
import { Button } from './button';
import { Text, useLargeText } from './text';
import { TodoBox, useCompletion } from './todo';

const ICONS = {
  appointment: CalendarDays,
  google: CalendarDays,
  phone: Smartphone,
  reminder: Bell,
  automation: Target,
  todo: ListChecks,
} as const satisfies Record<DayItem['kind'], unknown>;

/** Where something is kept, and can be changed. Nothing for what belongs to the phone. */
function useOpen({ kind, id, day, repeats, link }: DayItem): (() => void) | undefined {
  const router = useRouter();
  switch (kind) {
    case 'appointment':
      return () =>
        router.push({ pathname: '/appointments/[id]', params: repeats ? { id, day } : { id } });
    case 'reminder':
    case 'automation':
      return () => router.push({ pathname: '/automations/[id]', params: { id } });
    case 'todo':
      return () => router.push({ pathname: '/todos/[id]', params: { id } });
    case 'google':
      return link ? () => void openLink(link) : undefined;
    case 'phone':
      return undefined;
  }
}

/** The things of a day along the line of its hours. */
export function Timeline({
  date,
  items,
  now,
}: {
  date: string;
  items: DayItem[];
  /** Shown on the line, when the day is today. */
  now: Date | null;
}) {
  const timed = items.some((item) => !item.allDay);
  const next = items.findIndex(
    (item) => !item.allDay && now !== null && Date.parse(item.startsAt) > now.getTime(),
  );
  const place = now === null || !timed ? -1 : next === -1 ? items.length : next;
  return (
    <View style={styles.timeline}>
      {items.map((item, index) => (
        <Fragment key={`${item.kind}:${item.id}:${item.startsAt}`}>
          {index === place && now && <Now at={now} />}
          <Item item={item} date={date} now={now} last={index === items.length - 1} />
        </Fragment>
      ))}
      {place === items.length && now && <Now at={now} />}
    </View>
  );
}

function Now({ at }: { at: Date }) {
  const { t } = useTranslation();
  const large = useLargeText();
  const time = formatTime(at);
  return (
    <View accessible role="img" aria-label={t('agenda.now', { time })} style={styles.now}>
      <Text variant="caption" tone="cyan" aria-hidden style={[styles.figures, !large && styles.at]}>
        {time}
      </Text>
      <View style={styles.nowDot} />
      <View style={styles.nowLine} />
    </View>
  );
}

function Item({
  item,
  date,
  now,
  last,
}: {
  item: DayItem;
  date: string;
  now: Date | null;
  last: boolean;
}) {
  const { t } = useTranslation();
  const large = useLargeText();
  const open = useOpen(item);
  const { kind, title, notes, location, startsAt, endsAt, allDay } = item;
  const Icon = ICONS[kind];
  const over = now !== null && isOver(item, now);
  const begun = now !== null && Date.parse(startsAt) <= now.getTime();
  const running = begun && !over && !allDay && endsAt !== null;
  const late = kind === 'todo' && begun;
  const details = [
    kind === 'reminder' && notes !== title ? notes : location,
    kind === 'appointment' ? '' : t(`agenda.kinds.${kind}`),
    item.often ? t('agenda.often') : item.repeats ? t('agenda.repeats') : '',
  ].filter(Boolean);
  const hours = <HoursOf item={item} date={date} inLine={large} />;
  return (
    <View style={[styles.item, over && styles.over]}>
      <Pressable
        accessibilityRole={open ? 'button' : undefined}
        disabled={!open}
        onPress={open}
        style={({ pressed }) => [styles.open, pressed && styles.pressed]}
      >
        {!large && <View style={styles.at}>{hours}</View>}
        <View style={styles.rail}>
          <View style={[styles.icon, running && styles.iconOn]}>
            <Icon size={15} color={running ? colors.onAccent : colors.cyan} />
          </View>
          {!last && <View style={styles.line} />}
        </View>
        <View style={styles.words}>
          {large && hours}
          <Text variant="callout" numberOfLines={3} style={styles.title}>
            {title}
          </Text>
          {(running || late) && (
            <Text variant="caption" tone={late ? 'warning' : 'cyan'}>
              {t(late ? 'agenda.expired' : 'agenda.running')}
            </Text>
          )}
          {details.length > 0 && (
            <Text variant="caption" tone="muted" numberOfLines={3}>
              {details.join(' · ')}
            </Text>
          )}
          {item.overlaps && !over && (
            <Text variant="caption" tone="warning">
              {t('agenda.overlaps')}
            </Text>
          )}
        </View>
      </Pressable>
      {kind === 'todo' && <Completion item={item} />}
    </View>
  );
}

function Completion({ item: { id, title, priority } }: { item: DayItem }) {
  const { done, toggle } = useCompletion(id, false);
  return (
    <View style={styles.box}>
      <TodoBox title={title} done={done} urgent={priority === 'high'} onToggle={toggle} />
    </View>
  );
}

/** What of its hours falls on this day. */
function HoursOf({
  item: { startsAt, endsAt, allDay },
  date,
  inLine,
}: {
  item: DayItem;
  date: string;
  inLine: boolean;
}) {
  const { t } = useTranslation();
  const begins = dayOf(new Date(startsAt)) === date;
  const ends = endsAt !== null && dayOf(new Date(Date.parse(endsAt) - 1)) === date;
  const start = begins ? formatTime(startsAt) : '';
  const end = ends ? formatTime(endsAt) : '';
  if (allDay || (!begins && !ends)) {
    return (
      <Text variant="caption" tone="muted">
        {t('agenda.allDay')}
      </Text>
    );
  }
  if (inLine) {
    return (
      <Text variant="caption" tone="cyan" style={styles.figures}>
        {[start, end].filter(Boolean).join(' – ')}
      </Text>
    );
  }
  return (
    <>
      <Text variant="callout" style={[styles.figures, styles.title]}>
        {start || '…'}
      </Text>
      {end ? (
        <Text variant="caption" tone="faint" style={styles.figures}>
          {end}
        </Text>
      ) : null}
    </>
  );
}

const DAY = 'day';

/** Reads the day aloud. Its words come from the server, which writes them without any model. */
export function ListenToDay({ style }: { style?: StyleProp<ViewStyle> }) {
  const { t } = useTranslation();
  const serverVoice = useCapabilities()?.speech ?? false;
  const { voice } = useSettings();
  // Ready before the press: Safari speaks only if nothing comes in between.
  const text = useApi(API.getBriefing).data?.text;
  const speaking = useSpeech((state) => state.messageId === DAY);
  return (
    <Button
      small
      icon={speaking ? VolumeX : Volume2}
      label={t(speaking ? 'agenda.stopListening' : 'agenda.listen')}
      disabled={!text}
      onPress={() => {
        if (speaking) stopSpeaking();
        else if (text) void speak(DAY, text, { serverVoice, speed: voice.speed });
      }}
      style={style}
    />
  );
}

/** Asks JARVIS to put a day in order. */
export function OrganizeDay({ day, style }: { day: string; style?: StyleProp<ViewStyle> }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const ask = async () => {
    setBusy(true);
    try {
      await startConversation(
        day === dayOf(new Date())
          ? t('agenda.organizeToday')
          : t('agenda.organizeDay', { day: formatLongDay(day) }),
      );
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button
      small
      icon={Sparkles}
      label={t('agenda.organize')}
      busy={busy}
      onPress={() => void ask()}
      style={style}
    />
  );
}

const HOURS_WIDTH = 46;
const ICON = 28;

const styles = StyleSheet.create({
  timeline: { paddingVertical: space.xs },
  item: { flexDirection: 'row', alignItems: 'stretch' },
  over: { opacity: 0.5 },
  open: { flex: 1, minWidth: 0, flexDirection: 'row', gap: space.md, paddingHorizontal: space.lg },
  pressed: { backgroundColor: colors.pressed },
  at: { width: HOURS_WIDTH, paddingVertical: space.md },
  figures: { fontVariant: ['tabular-nums'] },
  rail: { alignItems: 'center', paddingTop: space.md - 2 },
  icon: {
    width: ICON,
    height: ICON,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.lineStrong,
    backgroundColor: colors.accentSoft,
  },
  iconOn: { backgroundColor: colors.cyan, borderColor: colors.cyan },
  line: { flex: 1, width: 1, marginTop: space.xs, backgroundColor: colors.lineStrong },
  words: { flex: 1, minWidth: 0, gap: 2, paddingVertical: space.md },
  title: { fontWeight: '500' },
  box: { justifyContent: 'center', paddingRight: space.lg },
  now: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
  },
  nowDot: {
    width: 7,
    height: 7,
    marginHorizontal: (ICON - 7) / 2,
    borderRadius: 4,
    backgroundColor: colors.cyan,
    boxShadow: `0px 0px 8px ${colors.cyan}`,
  },
  nowLine: { flex: 1, height: 1, backgroundColor: colors.cyan, opacity: 0.6 },
});
