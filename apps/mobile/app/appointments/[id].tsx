import { API, type Appointment, type Repeat } from '@jarvis/types';
import { useLocalSearchParams } from 'expo-router';
import { Trash2 } from '@/components/icons';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/button';
import { DayPicker, TimePicker } from '@/components/date-picker';
import { Loaded } from '@/components/feedback';
import { Field, Labelled, Toggle } from '@/components/form';
import { PushStatus } from '@/components/push-status';
import { Header, Screen, useBack } from '@/components/screen';
import { Chip, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { dayOf, formatDay, formatLongDay } from '@/i18n/format';
import {
  hoursOf,
  instantsOf,
  isBackwards,
  moveStart,
  newHours,
  type Hours,
} from '@/services/appointments';
import { AGENDA, forget, useAction, useApi } from '@/services/query';
import { describeNotice } from '@/services/schedule';
import { useSession } from '@/services/session';
import { choose, confirm, showToast } from '@/stores/feedback';
import { space } from '@/theme';

const REPEATS: (Repeat | null)[] = [null, 'daily', 'weekdays', 'weekly', 'monthly', 'yearly'];
/** In minutes before the start; for a whole day, before its midnight, or after it when negative. */
const NOTICES = {
  timed: [null, 0, 10, 30, 60, 1_440],
  wholeDay: [null, -480, 240, 960, 9_600],
};
const USUAL_NOTICE = { timed: 30, wholeDay: -480 };
const kindOf = ({ allDay }: Hours) => (allDay ? 'wholeDay' : 'timed');

export default function AppointmentPage() {
  const { id, day } = useLocalSearchParams<{ id: string; day?: string }>();
  const isNew = id === 'new';
  const appointment = useApi(
    API.getAppointment,
    { params: { id }, query: day ? { day } : {} },
    { enabled: !isNew },
  );
  if (isNew) return <Editor appointment={null} day={day} />;
  if (appointment.data) {
    return <Editor key={`${id}:${day}`} appointment={appointment.data} day={day} />;
  }
  return (
    <Screen header={<Header />}>
      <Loaded query={appointment}>{() => null}</Loaded>
    </Screen>
  );
}

function Editor({ appointment, day }: { appointment: Appointment | null; day?: string }) {
  const { t } = useTranslation();
  const goBack = useBack();
  const timezone = useSession((state) => state.user?.timezone) ?? 'Europe/Rome';
  const [before] = useState(() =>
    appointment ? hoursOf(appointment, timezone) : newHours(day, timezone),
  );
  const [title, setTitle] = useState(appointment?.title ?? '');
  const [hours, setHours] = useState(before);
  const [location, setLocation] = useState(appointment?.location ?? '');
  const [notes, setNotes] = useState(appointment?.notes ?? '');
  const [repeat, setRepeat] = useState(appointment?.repeat ?? null);
  const [until, setUntil] = useState(appointment?.repeatUntil ?? null);
  const [notice, setNotice] = useState(
    appointment ? appointment.noticeMinutes : USUAL_NOTICE.timed,
  );
  /** One of the times of something that repeats. */
  const once = appointment?.repeat ? day : undefined;

  const leave = () => {
    forget(API.getAppointment);
    goBack();
  };
  const create = useAction(API.createAppointment, {
    refreshes: [...AGENDA],
    onSuccess: ({ startsAt }) => {
      // It can be on a day that the page behind does not show.
      const added = formatLongDay(dayOf(new Date(startsAt)));
      showToast(t('appointments.added', { day: added }), { tone: 'success' });
      leave();
    },
  });
  const update = useAction(API.updateAppointment, { refreshes: [...AGENDA], onSuccess: leave });
  const remove = useAction(API.deleteAppointment, { refreshes: [...AGENDA], onSuccess: leave });

  const [startDay = '', startTime = ''] = hours.start.split('T');
  const [endDay = '', endTime = ''] = hours.end.split('T');
  const backwards = isBackwards(hours);
  const endless = repeat !== null && until !== null && until < startDay;
  const setWholeDay = (allDay: boolean) => {
    const next = { ...hours, allDay };
    setHours(next);
    if (notice !== null) setNotice(USUAL_NOTICE[kindOf(next)]);
  };

  const save = async () => {
    const words = { title, location, notes };
    const rule = { repeat, repeatUntil: repeat ? until : null };
    const instants = instantsOf(hours, timezone);
    if (!appointment) {
      create.mutate({ body: { ...words, ...rule, ...instants, noticeMinutes: notice } });
      return;
    }
    const moved =
      hours.allDay !== before.allDay || hours.start !== before.start || hours.end !== before.end;
    const body = { ...words, ...rule, noticeMinutes: notice, ...(moved ? instants : {}) };
    const params = { id: appointment.id };
    if (!once) {
      update.mutate({ params, query: {}, body });
      return;
    }
    const sameRule =
      rule.repeat === appointment.repeat && rule.repeatUntil === appointment.repeatUntil;
    // A new rule is about all of them.
    const scope = sameRule
      ? await choose({
          title: t('appointments.changeWhich'),
          choices: [
            { value: 'one' as const, label: t('appointments.onlyOne', { day: formatDay(once) }) },
            { value: 'all' as const, label: t('appointments.all') },
          ],
        })
      : 'all';
    if (scope) update.mutate({ params, query: { day: once, scope }, body });
  };
  const askRemove = async () => {
    if (!appointment) return;
    const params = { id: appointment.id };
    if (once) {
      const scope = await choose({
        title: t('appointments.deleteWhich'),
        choices: [
          {
            value: 'one' as const,
            label: t('appointments.onlyOne', { day: formatDay(once) }),
            destructive: true,
          },
          { value: 'all' as const, label: t('appointments.all'), destructive: true },
        ],
      });
      if (scope) remove.mutate({ params, query: scope === 'one' ? { day: once } : {} });
      return;
    }
    const agreed = await confirm({
      title: t('appointments.delete'),
      message: appointment.title,
      action: t('common.delete'),
      destructive: true,
    });
    if (agreed) remove.mutate({ params, query: {} });
  };

  const notices = NOTICES[kindOf(hours)];
  return (
    <Screen
      form
      header={
        <Header
          back={appointment ? 'arrow' : 'close'}
          title={t(appointment ? 'appointments.one' : 'appointments.new')}
        />
      }
      footer={
        <Button
          kind="primary"
          label={t(appointment ? 'common.save' : 'common.add')}
          disabled={!title.trim() || backwards || endless}
          busy={create.isPending || update.isPending}
          onPress={() => void save()}
        />
      }
    >
      <Field
        label={t('appointments.what')}
        value={title}
        onChangeText={setTitle}
        maxLength={200}
        autoFocus={!appointment}
      />
      <View style={styles.group}>
        <Section>
          <Toggle title={t('appointments.wholeDay')} value={hours.allDay} onChange={setWholeDay} />
        </Section>
        <Labelled label={t('appointments.start')}>
          <DayPicker
            label={t('appointments.start')}
            value={startDay}
            onChange={(next) => setHours(moveStart(hours, `${next}T${startTime}`))}
          />
          {!hours.allDay && (
            <TimePicker
              label={t('appointments.start')}
              value={startTime}
              onChange={(next) => setHours(moveStart(hours, `${startDay}T${next}`))}
            />
          )}
        </Labelled>
        <Labelled label={t('appointments.end')}>
          <DayPicker
            label={t('appointments.end')}
            value={endDay}
            onChange={(next) => setHours({ ...hours, end: `${next}T${endTime}` })}
          />
          {!hours.allDay && (
            <TimePicker
              label={t('appointments.end')}
              value={endTime}
              onChange={(next) => setHours({ ...hours, end: `${endDay}T${next}` })}
            />
          )}
          {backwards && (
            <Text variant="caption" tone="danger" role="alert">
              {t('appointments.backwards')}
            </Text>
          )}
        </Labelled>
      </View>
      <Field
        label={`${t('appointments.where')} (${t('common.optional')})`}
        value={location}
        onChangeText={setLocation}
        maxLength={300}
      />
      <Labelled label={t('appointments.repeat')}>
        <View style={styles.chips}>
          {REPEATS.map((value) => (
            <Chip
              key={value ?? 'never'}
              label={t(`appointments.repeats.${value ?? 'never'}`)}
              selected={repeat === value}
              onPress={() => setRepeat(value)}
            />
          ))}
        </View>
        {repeat && (
          <>
            <Section>
              <Toggle
                title={t('appointments.hasUntil')}
                value={until !== null}
                onChange={(limited) => setUntil(limited ? startDay : null)}
              />
            </Section>
            {until !== null && (
              <DayPicker label={t('appointments.until')} value={until} onChange={setUntil} />
            )}
            {endless && (
              <Text variant="caption" tone="danger" role="alert">
                {t('appointments.untilBefore')}
              </Text>
            )}
          </>
        )}
      </Labelled>
      <Labelled label={t('appointments.notice')}>
        <View style={styles.chips}>
          {(notices.includes(notice) ? notices : [...notices, notice]).map((minutes) => (
            <Chip
              key={minutes ?? 'none'}
              label={describeNotice(minutes, hours.allDay)}
              selected={notice === minutes}
              onPress={() => setNotice(minutes)}
            />
          ))}
        </View>
        {notice !== null && <PushStatus forReminders />}
      </Labelled>
      <Field
        label={`${t('appointments.notes')} (${t('common.optional')})`}
        value={notes}
        onChangeText={setNotes}
        multiline
        maxLength={4_000}
      />
      {appointment && (
        <Button
          kind="danger"
          icon={Trash2}
          label={t('appointments.delete')}
          busy={remove.isPending}
          onPress={() => void askRemove()}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  group: { gap: space.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
