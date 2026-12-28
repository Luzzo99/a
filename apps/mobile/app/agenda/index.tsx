import { addDays, weekdayOf } from '@jarvis/shared';
import { API } from '@jarvis/types';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  BellRing,
  CalendarDays,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Plus,
} from '@/components/icons';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ListenToDay, OrganizeDay, Timeline } from '@/components/agenda';
import { Button, Choice, IconButton } from '@/components/button';
import { Month } from '@/components/date-picker';
import { Empty, Loaded } from '@/components/feedback';
import { Header, Screen } from '@/components/screen';
import { Card, Divider, Row, Section } from '@/components/surface';
import { FIXED_ROOM, Text } from '@/components/text';
import { TodoRow } from '@/components/todo';
import { useNow } from '@/hooks/use-now';
import { useTranslation } from '@/i18n';
import { capitalized, dayOf, formatDay, formatLongDay } from '@/i18n/format';
import { useDays, type Day, type DayItem } from '@/services/agenda';
import { AGENDA, refresh, useApi } from '@/services/query';
import { weekdayName } from '@/services/schedule';
import { MAX_WIDTH, colors, radius, space } from '@/theme';

const WEEK = 7;

/** An address can be written by hand. */
function readDay(text: string | undefined): string | null {
  const written = /^\d{4}-\d\d-\d\d$/.test(text ?? '') && Date.parse(`${text}T00:00:00Z`);
  // "31 February" would otherwise be some other day.
  return text && written && addDays(text, 0) === text ? text : null;
}

export default function Agenda() {
  const { t } = useTranslation();
  const router = useRouter();
  const params = useLocalSearchParams<{ day?: string }>();
  const now = useNow();
  const today = dayOf(now);
  const day = readDay(params.day) ?? today;
  const monday = addDays(day, -((weekdayOf(day) + 6) % WEEK));
  const agenda = useDays(monday, WEEK);
  const [choosing, setChoosing] = useState(false);
  const [pulling, setPulling] = useState(false);
  const show = (next: string) => router.setParams({ day: next });
  const add = () => router.push({ pathname: '/appointments/[id]', params: { id: 'new', day } });
  return (
    <Screen
      header={
        <>
          <Header
            title={t('agenda.title')}
            actions={
              <>
                <IconButton
                  icon={CalendarRange}
                  label={t('agenda.chooseDay')}
                  color={choosing ? colors.cyan : colors.text}
                  onPress={() => setChoosing(!choosing)}
                />
                <IconButton icon={Plus} label={t('appointments.new')} onPress={add} size={25} />
              </>
            }
          />
          <Week
            monday={monday}
            day={day}
            today={today}
            days={agenda.data?.days ?? []}
            onShow={show}
          />
        </>
      }
      refreshing={pulling}
      onRefresh={() => {
        setPulling(true);
        refresh(...AGENDA);
        void agenda.refetch().finally(() => setPulling(false));
      }}
      contentStyle={styles.content}
    >
      {choosing && (
        <Card style={styles.month}>
          <Month
            value={day}
            onChange={(next) => {
              show(next);
              setChoosing(false);
            }}
          />
        </Card>
      )}
      <Loaded query={agenda}>
        {({ days, late, missing }) => (
          <>
            <TheDay
              day={days.find(({ date }) => date === day) ?? { date: day, items: [] }}
              today={today}
              now={day === today ? now : null}
              onAdd={add}
            />
            {missing.includes('google') && (
              <Text variant="caption" tone="warning">
                {t('agenda.missing')}
              </Text>
            )}
            <View style={styles.buttons}>
              {day === today && <ListenToDay style={styles.button} />}
              {day >= today && <OrganizeDay day={day} style={styles.button} />}
            </View>
            {day === today && late.length > 0 && (
              <Section title={t('agenda.late')}>
                {late.map((todo, index) => (
                  <View key={todo.id}>
                    {index > 0 && <Divider />}
                    <TodoRow
                      todo={todo}
                      onPress={() =>
                        router.push({ pathname: '/todos/[id]', params: { id: todo.id } })
                      }
                    />
                  </View>
                ))}
              </Section>
            )}
            {day === today && <DailySummary />}
          </>
        )}
      </Loaded>
    </Screen>
  );
}

function TheDay({
  day,
  today,
  now,
  onAdd,
}: {
  day: Day;
  today: string;
  now: Date | null;
  onAdd: () => void;
}) {
  const { t } = useTranslation();
  const { date, items } = day;
  const name = formatLongDay(date);
  const title =
    date === today
      ? t('dates.todayIs', { day: name })
      : date === addDays(today, 1)
        ? t('dates.tomorrowIs', { day: name })
        : date === addDays(today, -1)
          ? t('dates.yesterdayIs', { day: name })
          : capitalized(name);
  return (
    <Section title={title} plain={items.length === 0}>
      {items.length === 0 ? (
        <Empty
          icon={CalendarDays}
          title={t('agenda.free')}
          text={t('agenda.freeText')}
          action={<Button kind="primary" label={t('appointments.new')} onPress={onAdd} />}
        />
      ) : (
        <Timeline date={date} items={items} now={now} />
      )}
    </Section>
  );
}

/** One week at a time, with a sign on the days that hold something. */
function Week({
  monday,
  day,
  today,
  days,
  onShow,
}: {
  monday: string;
  day: string;
  today: string;
  days: Day[];
  onShow: (day: string) => void;
}) {
  const { t } = useTranslation();
  const sunday = addDays(monday, WEEK - 1);
  const year = sunday.slice(0, 4);
  return (
    <View style={styles.week}>
      <View style={styles.weekHead}>
        <IconButton
          icon={ChevronLeft}
          label={t('agenda.previousWeek')}
          onPress={() => onShow(addDays(day, -WEEK))}
        />
        <Text variant="label" tone="muted" align="center" style={styles.grow}>
          {`${formatDay(monday)} – ${formatDay(sunday)}${year === today.slice(0, 4) ? '' : ` ${year}`}`}
        </Text>
        {day !== today && (
          <Button small kind="ghost" label={t('agenda.today')} onPress={() => onShow(today)} />
        )}
        <IconButton
          icon={ChevronRight}
          label={t('agenda.nextWeek')}
          onPress={() => onShow(addDays(day, WEEK))}
        />
      </View>
      <View role="radiogroup" aria-label={t('agenda.chooseDay')} style={styles.days}>
        {Array.from({ length: WEEK }, (_, index) => {
          const date = addDays(monday, index);
          const items = days.find((item) => item.date === date)?.items ?? [];
          return (
            <DayOfWeek
              key={date}
              date={date}
              items={items}
              selected={date === day}
              isToday={date === today}
              onPress={() => onShow(date)}
            />
          );
        })}
      </View>
    </View>
  );
}

const ENGAGEMENTS: DayItem['kind'][] = ['appointment', 'google', 'phone'];

function DayOfWeek({
  date,
  items,
  selected,
  isToday,
  onPress,
}: {
  date: string;
  items: DayItem[];
  selected: boolean;
  isToday: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const tone = selected ? 'cyan' : isToday ? 'text' : 'muted';
  return (
    <Choice
      accessibilityRole="radio"
      accessibilityLabel={`${formatLongDay(date)}, ${t('agenda.things', { count: items.length })}`}
      aria-checked={selected}
      onPress={onPress}
      style={[styles.day, isToday && styles.today, selected && styles.dayOn]}
    >
      <Text variant="caption" tone={tone} maxFontSizeMultiplier={FIXED_ROOM}>
        {weekdayName(weekdayOf(date), 'short')}
      </Text>
      <Text variant="heading" tone={tone} maxFontSizeMultiplier={FIXED_ROOM}>
        {Number(date.slice(8))}
      </Text>
      <View style={styles.signs}>
        {items.slice(0, 3).map(({ kind, id, startsAt }) => (
          <View
            key={`${kind}:${id}:${startsAt}`}
            style={[styles.sign, ENGAGEMENTS.includes(kind) && styles.engagement]}
          />
        ))}
      </View>
    </Choice>
  );
}

/** Offers the summary of every morning to who does not have it yet. */
function DailySummary() {
  const { t } = useTranslation();
  const router = useRouter();
  const automations = useApi(API.listAutomations).data;
  if (!automations || automations.items.some(({ action }) => action.type === 'briefing')) {
    return null;
  }
  return (
    <Section>
      <Row
        icon={BellRing}
        title={t('agenda.everyMorning')}
        subtitle={t('agenda.everyMorningText')}
        lines={3}
        onPress={() =>
          router.push({ pathname: '/automations/[id]', params: { id: 'new', kind: 'briefing' } })
        }
      />
    </Section>
  );
}

const styles = StyleSheet.create({
  content: { gap: space.lg, paddingTop: space.lg },
  grow: { flex: 1, minWidth: 0 },
  month: { padding: 0 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  button: { flexGrow: 1 },
  week: {
    width: '100%',
    maxWidth: MAX_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: space.md,
    paddingBottom: space.sm,
    backgroundColor: colors.background,
  },
  weekHead: { flexDirection: 'row', alignItems: 'center', minHeight: 44 },
  days: { flexDirection: 'row', gap: 2 },
  day: {
    flex: 1,
    minWidth: 0,
    minHeight: 66,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
  },
  dayOn: { backgroundColor: colors.accentSoft, borderColor: colors.cyan },
  today: { borderColor: colors.lineStrong },
  signs: { flexDirection: 'row', gap: 3, height: 5 },
  sign: { width: 5, height: 5, borderRadius: 3, backgroundColor: colors.faint },
  engagement: { backgroundColor: colors.cyan },
});
