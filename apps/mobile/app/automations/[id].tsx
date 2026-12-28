import { API, type Automation, type AutomationAction } from '@jarvis/types';
import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Copy, Play, RotateCw, SearchX, Trash2 } from '@/components/icons';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, IconButton } from '@/components/button';
import { DayPicker, TimePicker } from '@/components/date-picker';
import { Empty, Loaded } from '@/components/feedback';
import { Field, Labelled, Segmented } from '@/components/form';
import { Header, Screen, useBack } from '@/components/screen';
import { Card, Chip, Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { formatMoment } from '@/i18n/format';
import { useStandalone } from '@/services/capabilities';
import { AGENDA, useAction, useApi } from '@/services/query';
import {
  defaultSchedule,
  toSchedule,
  toTrigger,
  weekdayName,
  type Schedule,
} from '@/services/schedule';
import { useSession } from '@/services/session';
import { confirm, showToast } from '@/stores/feedback';
import { colors, space } from '@/theme';

const refreshes = [API.listAutomations, API.getDashboard, ...AGENDA];
/** When most people begin their day. */
const MORNING = { repeat: 'daily', time: '07:30' } as const;

export default function AutomationPage() {
  const { t } = useTranslation();
  const { id, kind } = useLocalSearchParams<{ id: string; kind?: string }>();
  const automations = useApi(API.listAutomations);
  // The address of a new webhook is shown once: it must survive the passage to the saved page.
  const [webhookUrl, setWebhookUrl] = useState<string | null>(null);
  if (id === 'new') {
    return <Editor automation={null} briefing={kind === 'briefing'} onWebhook={setWebhookUrl} />;
  }
  const automation = automations.data?.items.find((item) => item.id === id);
  if (automation) {
    return (
      <Editor key={id} automation={automation} webhookUrl={webhookUrl} onWebhook={setWebhookUrl} />
    );
  }
  return (
    <Screen header={<Header />}>
      <Loaded query={automations}>
        {() => <Empty icon={SearchX} title={t('errors.codes.not_found')} />}
      </Loaded>
    </Screen>
  );
}

function Editor({
  automation,
  briefing = false,
  webhookUrl = null,
  onWebhook,
}: {
  automation: Automation | null;
  /** The new one is the summary of the day, unless the user chooses something else. */
  briefing?: boolean;
  webhookUrl?: string | null;
  onWebhook: (url: string | null) => void;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const goBack = useBack();
  const timezone = useSession((state) => state.user?.timezone) ?? 'Europe/Rome';
  const standalone = useStandalone();
  const [kind, setKind] = useState<AutomationAction['type']>(
    automation?.action.type ?? (briefing ? 'briefing' : 'reminder'),
  );
  const [name, setName] = useState(automation?.name ?? '');
  const [text, setText] = useState(automation ? wordsOf(automation.action) : '');
  const [schedule, setSchedule] = useState<Schedule>(
    automation
      ? toSchedule(automation.trigger, timezone)
      : { ...defaultSchedule(timezone), ...(briefing ? MORNING : {}) },
  );
  const create = useAction(API.createAutomation, {
    refreshes,
    onSuccess: (created) => {
      onWebhook(created.webhookUrl);
      if (!created.webhookUrl) return goBack();
      router.setParams({ id: created.automation.id });
    },
  });
  const update = useAction(API.updateAutomation, {
    refreshes,
    onSuccess: () => {
      showToast(t('common.saved'), { tone: 'success' });
      goBack();
    },
  });

  const trimmed = text.trim();
  const choose = (next: AutomationAction['type']) => {
    setKind(next);
    if (next === 'briefing' && !automation) setSchedule({ ...schedule, ...MORNING });
  };
  const valid =
    trimmed.length >= { reminder: 1, briefing: 0, goal: 5 }[kind] &&
    (schedule.repeat !== 'weekly' || schedule.weekdays.length > 0) &&
    (schedule.repeat !== 'custom' || schedule.expression.trim().length >= 9);
  const save = () => {
    const body = {
      // The first words are a good name when the user gives none.
      name:
        name.trim() || (kind === 'briefing' ? t('automations.dailySummary') : trimmed.slice(0, 60)),
      trigger: toTrigger(schedule, timezone),
      action: actionOf(kind, trimmed),
    };
    if (automation) update.mutate({ params: { id: automation.id }, body });
    else create.mutate({ body });
  };
  return (
    <Screen
      form
      header={
        <Header
          back={automation ? 'arrow' : 'close'}
          title={automation ? automation.name : t('automations.new')}
        />
      }
      footer={
        <Button
          kind="primary"
          label={t(automation ? 'common.save' : 'common.add')}
          disabled={!valid}
          busy={create.isPending || update.isPending}
          onPress={save}
        />
      }
    >
      {webhookUrl && <WebhookAddress url={webhookUrl} />}
      <Labelled label={t('automations.action')}>
        <Segmented
          label={t('automations.action')}
          value={kind}
          onChange={choose}
          options={(['reminder', 'briefing', 'goal'] as const)
            .filter((value) => !(standalone && value === 'goal'))
            .map((value) => ({ value, label: t(`automations.${value}`) }))}
        />
      </Labelled>
      {kind === 'briefing' ? (
        <Text variant="callout" tone="muted">
          {t('automations.briefingText')}
        </Text>
      ) : (
        <Field
          key={kind}
          label={t(kind === 'reminder' ? 'automations.message' : 'automations.objective')}
          hint={kind === 'goal' ? t('automations.objectiveHint') : undefined}
          value={text}
          onChangeText={setText}
          multiline={kind === 'goal'}
          maxLength={kind === 'reminder' ? 500 : 4_000}
          autoFocus={!automation}
        />
      )}
      <Field
        label={`${t('automations.name')} (${t('common.optional')})`}
        value={name}
        onChangeText={setName}
        maxLength={120}
      />
      <When schedule={schedule} onChange={setSchedule} webhooks={kind === 'goal'} />
      {standalone && (
        <Text variant="caption" tone="muted">
          {t('standalone.reminders')}
        </Text>
      )}
      {automation && <Manage automation={automation} onWebhook={onWebhook} onDeleted={goBack} />}
    </Screen>
  );
}

function wordsOf(action: AutomationAction): string {
  if (action.type === 'briefing') return '';
  return action.type === 'reminder' ? action.message : action.objective;
}

function actionOf(type: AutomationAction['type'], words: string): AutomationAction {
  if (type === 'briefing') return { type };
  return type === 'reminder' ? { type, message: words } : { type, objective: words };
}

function When({
  schedule,
  onChange,
  webhooks,
}: {
  schedule: Schedule;
  onChange: (schedule: Schedule) => void;
  webhooks: boolean;
}) {
  const { t } = useTranslation();
  const set = (change: Partial<Schedule>) => onChange({ ...schedule, ...change });
  const { repeat } = schedule;
  const choices: Schedule['repeat'][] = ['once', 'daily', 'weekly', 'monthly'];
  if (webhooks || repeat === 'webhook') choices.push('webhook');
  if (repeat === 'custom') choices.push('custom');
  return (
    <Labelled label={t('automations.when')}>
      <View style={styles.chips}>
        {choices.map((value) => (
          <Chip
            key={value}
            label={t(`automations.repeat.${value}`)}
            selected={repeat === value}
            onPress={() => set({ repeat: value })}
          />
        ))}
      </View>
      {repeat === 'once' && <DayPicker value={schedule.day} onChange={(day) => set({ day })} />}
      {repeat === 'weekly' && (
        <View style={styles.chips}>
          {[1, 2, 3, 4, 5, 6, 0].map((day) => {
            const selected = schedule.weekdays.includes(day);
            return (
              <Chip
                key={day}
                label={weekdayName(day, 'short')}
                multiple
                selected={selected}
                onPress={() =>
                  set({
                    weekdays: selected
                      ? schedule.weekdays.filter((other) => other !== day)
                      : [...schedule.weekdays, day],
                  })
                }
              />
            );
          })}
        </View>
      )}
      {repeat === 'monthly' && (
        <View style={styles.chips}>
          {/* Every month has these days. */}
          {[1, 5, 10, 15, 20, 25, 28].map((monthDay) => (
            <Chip
              key={monthDay}
              label={String(monthDay)}
              selected={schedule.monthDay === monthDay}
              onPress={() => set({ monthDay })}
            />
          ))}
        </View>
      )}
      {repeat === 'custom' && (
        <Field
          label={t('automations.rule')}
          hint={t('automations.ruleHint')}
          value={schedule.expression}
          onChangeText={(expression) => set({ expression })}
          exact
        />
      )}
      {repeat === 'webhook' && (
        <Text variant="caption" tone="muted">
          {t('automations.webhookText')}
        </Text>
      )}
      {repeat !== 'custom' && repeat !== 'webhook' && (
        <TimePicker value={schedule.time} onChange={(time) => set({ time })} />
      )}
    </Labelled>
  );
}

function WebhookAddress({ url }: { url: string }) {
  const { t } = useTranslation();
  return (
    <Card style={styles.address}>
      <Text variant="heading">{t('automations.address')}</Text>
      <Text variant="caption" tone="warning">
        {t('automations.addressText')}
      </Text>
      <View style={styles.copy}>
        <Text variant="caption" selectable style={{ flex: 1 }}>
          {url}
        </Text>
        <IconButton
          icon={Copy}
          label={t('common.copy')}
          color={colors.cyan}
          onPress={() => {
            void Clipboard.setStringAsync(url);
            showToast(t('common.copied'));
          }}
        />
      </View>
    </Card>
  );
}

function Manage({
  automation,
  onWebhook,
  onDeleted,
}: {
  automation: Automation;
  onWebhook: (url: string | null) => void;
  onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const params = { id: automation.id };
  const runs = useApi(API.listAutomationRuns, { params, query: { limit: 5 } });
  const run = useAction(API.runAutomation, {
    refreshes: [...refreshes, API.listAutomationRuns, API.listGoals],
    onSuccess: ({ goalId }) => {
      if (goalId) router.push({ pathname: '/goals/[id]', params: { id: goalId } });
      else showToast(t('automations.started'), { tone: 'success' });
    },
  });
  const rotate = useAction(API.rotateWebhook, {
    refreshes,
    onSuccess: ({ webhookUrl }) => onWebhook(webhookUrl),
  });
  const remove = useAction(API.deleteAutomation, { refreshes, onSuccess: onDeleted });
  const askRemove = async () => {
    const agreed = await confirm({
      title: t('automations.delete'),
      message: automation.name,
      action: t('common.delete'),
      destructive: true,
    });
    if (agreed) remove.mutate({ params });
  };
  const askRotate = async () => {
    const agreed = await confirm({
      title: t('automations.rotate'),
      message: t('automations.rotateText'),
      action: t('common.confirm'),
    });
    if (agreed) rotate.mutate({ params });
  };
  return (
    <>
      {runs.data && runs.data.items.length > 0 && (
        <Section title={t('automations.runs')}>
          {runs.data.items.map((item, index) => (
            <View key={item.id}>
              {index > 0 && <Divider />}
              <Row
                title={formatMoment(item.scheduledFor)}
                subtitle={item.error ?? t(`automations.run.${item.status}`)}
                {...(item.goalId
                  ? {
                      onPress: () =>
                        router.push({ pathname: '/goals/[id]', params: { id: item.goalId! } }),
                    }
                  : {})}
              />
            </View>
          ))}
        </Section>
      )}
      <View style={styles.manage}>
        <Button
          icon={Play}
          label={t('automations.runNow')}
          busy={run.isPending}
          onPress={() => run.mutate({ params })}
        />
        {automation.trigger.type === 'webhook' && (
          <Button
            icon={RotateCw}
            label={t('automations.rotate')}
            busy={rotate.isPending}
            onPress={() => void askRotate()}
          />
        )}
        <Button
          kind="danger"
          icon={Trash2}
          label={t('automations.delete')}
          busy={remove.isPending}
          onPress={() => void askRemove()}
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  address: { borderColor: colors.cyan },
  copy: { flexDirection: 'row', alignItems: 'center' },
  manage: { gap: space.md },
});
