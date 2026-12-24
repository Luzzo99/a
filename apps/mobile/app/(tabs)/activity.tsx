import { API, FINISHED_GOAL_STATUSES } from '@jarvis/types';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  AlarmClock,
  Bell,
  CircleCheckBig,
  ListChecks,
  Plus,
  Target,
  Webhook,
} from '@/components/icons';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, IconButton } from '@/components/button';
import { Empty, Loaded } from '@/components/feedback';
import { Segmented, Switch } from '@/components/form';
import { PushStatus } from '@/components/push-status';
import { Header, Screen } from '@/components/screen';
import { Card, Chip, Divider, ProgressBar, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { TodoRow } from '@/components/widgets';
import { useTranslation } from '@/i18n';
import { formatAgo, formatMoment } from '@/i18n/format';
import { useAction, useApi, usePages } from '@/services/query';
import { describeTrigger } from '@/services/schedule';
import { space } from '@/theme';

const VIEWS = ['goals', 'automations', 'todos'] as const;
type Tab = (typeof VIEWS)[number];

export default function Activity() {
  const { t } = useTranslation();
  const router = useRouter();
  const params = useLocalSearchParams<{ view?: Tab }>();
  const view = VIEWS.find((item) => item === params.view) ?? 'goals';
  const paths = {
    goals: '/goals/[id]',
    automations: '/automations/[id]',
    todos: '/todos/[id]',
  } as const;
  const add = () => router.push({ pathname: paths[view], params: { id: 'new' } });
  return (
    <Screen
      tabs
      header={
        <Header
          back="none"
          title={t('tabs.activity')}
          actions={<IconButton icon={Plus} label={t(`${view}.new`)} onPress={add} size={25} />}
        />
      }
      contentStyle={{ gap: space.lg }}
    >
      <Segmented
        label={t('tabs.activity')}
        value={view}
        onChange={(next) => router.setParams({ view: next })}
        options={VIEWS.map((value) => ({ value, label: t(`${value}.title`) }))}
      />
      {view === 'goals' && <Goals onAdd={add} />}
      {view === 'automations' && <Automations onAdd={add} />}
      {view === 'todos' && <Todos onAdd={add} />}
    </Screen>
  );
}

function Goals({ onAdd }: { onAdd: () => void }) {
  const { t } = useTranslation();
  const router = useRouter();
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
            {goals.items.map((goal) => {
              const finished = FINISHED_GOAL_STATUSES.has(goal.status);
              const waiting = goal.status.startsWith('awaiting');
              return (
                <Card
                  key={goal.id}
                  onPress={() => router.push({ pathname: '/goals/[id]', params: { id: goal.id } })}
                >
                  <Text variant="callout" numberOfLines={3} style={styles.medium}>
                    {goal.objective}
                  </Text>
                  {!finished && <ProgressBar value={goal.progress} label={goal.objective} />}
                  <View style={styles.between}>
                    <Chip
                      label={t(`goals.status.${goal.status}`)}
                      tone={
                        waiting
                          ? 'warning'
                          : goal.status === 'completed'
                            ? 'success'
                            : goal.status === 'failed'
                              ? 'danger'
                              : finished
                                ? 'muted'
                                : 'cyan'
                      }
                    />
                    <Text variant="caption" tone="faint">
                      {formatAgo(goal.finishedAt ?? goal.createdAt)}
                    </Text>
                  </View>
                </Card>
              );
            })}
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
  const update = useAction(API.updateAutomation, {
    refreshes: [API.listAutomations, API.getDashboard],
  });
  return (
    <Loaded query={automations}>
      {({ items }) =>
        items.length === 0 ? (
          <Empty
            icon={AlarmClock}
            title={t('automations.empty')}
            text={t('automations.emptyText')}
            action={<Button kind="primary" label={t('automations.new')} onPress={onAdd} />}
          />
        ) : (
          <>
            {items.some((item) => item.enabled && item.action.type === 'reminder') && (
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
                      icon={
                        item.trigger.type === 'webhook'
                          ? Webhook
                          : item.action.type === 'reminder'
                            ? Bell
                            : Target
                      }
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
  medium: { fontWeight: '500' },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  chips: { flexDirection: 'row', gap: space.sm },
});
