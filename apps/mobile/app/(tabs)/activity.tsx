import { API } from '@jarvis/types';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  AlarmClock,
  Bell,
  CalendarDays,
  CircleCheckBig,
  ListChecks,
  Plus,
  Target,
  Webhook,
} from '@/components/icons';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { PastActivity, RunningActivity, StopAll } from '@/components/activity';
import { Button, IconButton } from '@/components/button';
import { Empty, Loaded } from '@/components/feedback';
import { Segmented, Switch } from '@/components/form';
import { GoalCard } from '@/components/goal-card';
import { LockButton } from '@/components/lock';
import { PushStatus } from '@/components/push-status';
import { Header, Screen } from '@/components/screen';
import { Chip, Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { TodoRow } from '@/components/todo';
import { useTranslation } from '@/i18n';
import { formatMoment } from '@/i18n/format';
import { useStandalone } from '@/services/capabilities';
import { AGENDA, useAction, useApi, usePages } from '@/services/query';
import { describeTrigger } from '@/services/schedule';
import { space } from '@/theme';

const VIEWS = ['now', 'goals', 'automations', 'todos'] as const;
/** Short: four of them stand in the width of a phone. */
const LABELS = {
  now: 'activities.title',
  goals: 'goals.title',
  automations: 'automations.title',
  todos: 'todos.open',
} as const;
type Tab = (typeof VIEWS)[number];
const ICONS = { reminder: Bell, briefing: CalendarDays, goal: Target } as const;

export default function Activity() {
  const { t } = useTranslation();
  const router = useRouter();
  const params = useLocalSearchParams<{ view?: Tab }>();
  const view = VIEWS.find((item) => item === params.view) ?? 'now';
  /** What is going on is, for the most part, a goal: a new one is what can be added. */
  const kind = view === 'now' ? 'goals' : view;
  const paths = {
    goals: '/goals/[id]',
    automations: '/automations/[id]',
    todos: '/todos/[id]',
  } as const;
  const add = () => router.push({ pathname: paths[kind], params: { id: 'new' } });
  return (
    <Screen
      tabs
      header={
        <Header
          back="none"
          title={t('tabs.activity')}
          actions={<IconButton icon={Plus} label={t(`${kind}.new`)} onPress={add} size={25} />}
        />
      }
      contentStyle={{ gap: space.lg }}
    >
      <Segmented
        label={t('tabs.activity')}
        value={view}
        onChange={(next) => router.setParams({ view: next })}
        options={VIEWS.map((value) => ({
          value,
          label: t(LABELS[value]),
        }))}
      />
      {view === 'now' && <Now />}
      {view === 'goals' && <Goals onAdd={add} />}
      {view === 'automations' && <Automations onAdd={add} />}
      {view === 'todos' && <Todos onAdd={add} />}
    </Screen>
  );
}

function Now() {
  const { t } = useTranslation();
  const dashboard = useApi(API.getDashboard);
  const past = usePages(API.listActivities, { query: {} });
  return (
    <>
      <Loaded query={dashboard}>
        {({ activities }) =>
          activities.length === 0 ? (
            <Section title={t('widgets.goals')} plain>
              <Text variant="callout" tone="muted">
                {t('activities.noneText')}
              </Text>
            </Section>
          ) : (
            <>
              <Section title={t('widgets.goals')}>
                {activities.map((activity, index) => (
                  <View key={activity.id}>
                    {index > 0 && <Divider />}
                    <RunningActivity activity={activity} />
                  </View>
                ))}
              </Section>
              <View style={styles.stop}>
                <StopAll />
                {/* Stopped, JARVIS can begin again: locked, it cannot. */}
                <LockButton small />
              </View>
            </>
          )
        }
      </Loaded>
      <Loaded query={past}>
        {() => (
          <Section title={t('widgets.history')} plain={past.items.length === 0}>
            {past.items.length === 0 ? (
              <Text variant="callout" tone="muted">
                {t('activities.noHistory')}
              </Text>
            ) : (
              past.items.map((activity, index) => (
                <PastActivity
                  key={activity.id}
                  activity={activity}
                  last={index === past.items.length - 1}
                />
              ))
            )}
          </Section>
        )}
      </Loaded>
      {past.hasNextPage && (
        <Button
          small
          label={t('common.loadMore')}
          busy={past.isFetchingNextPage}
          onPress={() => void past.fetchNextPage()}
        />
      )}
    </>
  );
}

function Goals({ onAdd }: { onAdd: () => void }) {
  const { t } = useTranslation();
  const goals = usePages(API.listGoals, { query: {} });
  return (
    <Loaded query={goals}>
      {() =>
        goals.items.length === 0 ? (
          <Empty
            icon={Target}
            title={t('goals.empty')}
            text={t('goals.emptyText')}
            action={<Button kind="primary" label={t('goals.new')} onPress={onAdd} />}
          />
        ) : (
          <View style={styles.list}>
            {goals.items.map((goal) => (
              <GoalCard key={goal.id} goal={goal} />
            ))}
            {goals.hasNextPage && (
              <Button
                small
                label={t('common.loadMore')}
                busy={goals.isFetchingNextPage}
                onPress={() => void goals.fetchNextPage()}
              />
            )}
          </View>
        )
      }
    </Loaded>
  );
}

function Automations({ onAdd }: { onAdd: () => void }) {
  const { t } = useTranslation();
  const router = useRouter();
  const automations = useApi(API.listAutomations);
  const standalone = useStandalone();
  const update = useAction(API.updateAutomation, {
    refreshes: [API.listAutomations, API.getDashboard, ...AGENDA],
  });
  return (
    <Loaded query={automations}>
      {({ items }) =>
        items.length === 0 ? (
          <Empty
            icon={AlarmClock}
            title={t('automations.empty')}
            text={t(standalone ? 'standalone.automations' : 'automations.emptyText')}
            action={<Button kind="primary" label={t('automations.new')} onPress={onAdd} />}
          />
        ) : (
          <>
            {items.some((item) => item.enabled && item.action.type !== 'goal') && (
              <PushStatus forReminders />
            )}
            <Section>
              {items.map((item, index) => {
                const changing = update.isPending && update.variables.params.id === item.id;
                const enabled = changing
                  ? (update.variables.body.enabled ?? item.enabled)
                  : item.enabled;
                return (
                  <View key={item.id}>
                    {index > 0 && <Divider />}
                    <Row
                      icon={item.trigger.type === 'webhook' ? Webhook : ICONS[item.action.type]}
                      title={item.name}
                      subtitle={
                        item.enabled && item.nextRunAt && item.trigger.type === 'cron'
                          ? `${describeTrigger(item.trigger)}\n${t('automations.next', { when: formatMoment(item.nextRunAt) })}`
                          : describeTrigger(item.trigger)
                      }
                      lines={3}
                      control={
                        <Switch
                          label={t('automations.enabled', { name: item.name })}
                          value={enabled}
                          onChange={(next) =>
                            update.mutate({ params: { id: item.id }, body: { enabled: next } })
                          }
                        />
                      }
                      onPress={() =>
                        router.push({ pathname: '/automations/[id]', params: { id: item.id } })
                      }
                    />
                  </View>
                );
              })}
            </Section>
          </>
        )
      }
    </Loaded>
  );
}

function Todos({ onAdd }: { onAdd: () => void }) {
  const { t } = useTranslation();
  const router = useRouter();
  const [status, setStatus] = useState<'open' | 'done'>('open');
  const todos = useApi(API.listTodos, { query: { status } });
  return (
    <>
      <View style={styles.chips}>
        {(['open', 'done'] as const).map((value) => (
          <Chip
            key={value}
            label={t(`todos.${value}`)}
            selected={status === value}
            onPress={() => setStatus(value)}
          />
        ))}
      </View>
      <Loaded query={todos}>
        {({ items }) =>
          items.length === 0 ? (
            <Empty
              icon={status === 'open' ? ListChecks : CircleCheckBig}
              title={t(status === 'open' ? 'todos.empty' : 'todos.noneDone')}
              action={
                status === 'open' && (
                  <Button kind="primary" label={t('todos.new')} onPress={onAdd} />
                )
              }
            />
          ) : (
            <Section>
              {items.map((todo, index) => (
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
          )
        }
      </Loaded>
    </>
  );
}

const styles = StyleSheet.create({
  list: { gap: space.md },
  stop: { gap: space.sm },
  chips: { flexDirection: 'row', gap: space.sm },
});
