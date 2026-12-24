import { API, type Dashboard, type DashboardWidgetId, type Todo } from '@jarvis/types';
import { useRouter, type Href } from 'expo-router';
import { Bell, Circle, CircleCheckBig } from '@/components/icons';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useTranslation } from '@/i18n';
import { formatAgo, formatMoment, formatMoney, formatNumber, isPast } from '@/i18n/format';
import { useAction } from '@/services/query';
import { colors, space } from '@/theme';
import { AgentIcon } from './agent-icon';
import { ApprovalCard } from './approval-card';
import { tap } from './button';
import { Card, Divider, ProgressBar, Row, Section } from './surface';
import { Text } from './text';

/** A widget of the home screen, with its part of the data already read. */
export function Widget({ id, data }: { id: DashboardWidgetId; data: Dashboard }) {
  switch (id) {
    case 'approvals':
      return <Approvals data={data} />;
    case 'goals':
      return <Goals data={data} />;
    case 'reminders':
      return <Reminders data={data} />;
    case 'todos':
      return <Todos data={data} />;
    case 'conversations':
      return <Conversations data={data} />;
    case 'memory':
      return <Memories data={data} />;
    case 'finance':
      return <Finance data={data} />;
    case 'usage':
      return <Usage data={data} />;
  }
}

function Frame({
  id,
  href,
  empty,
  children,
}: {
  id: DashboardWidgetId;
  href?: Href;
  /** Shown when there is nothing to list. */
  empty?: string | false;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <Section
      title={t(`widgets.${id}`)}
      plain={Boolean(empty)}
      action={
        href && (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={`${t('common.open')}: ${t(`widgets.${id}`)}`}
            onPress={() => router.push(href)}
            hitSlop={10}
          >
            <Text variant="label" tone="cyan">
              {t('common.open')}
            </Text>
          </Pressable>
        )
      }
    >
      {empty ? (
        <Text variant="callout" tone="faint">
          {empty}
        </Text>
      ) : (
        children
      )}
    </Section>
  );
}

const withDividers = (rows: ReactNode[]) =>
  rows.map((row, index) => (
    <View key={index}>
      {index > 0 && <Divider />}
      {row}
    </View>
  ));

function Approvals({ data }: { data: Dashboard }) {
  const { t } = useTranslation();
  // Nothing to decide, nothing to show: this widget exists to ask for attention.
  if (data.approvals.length === 0) return null;
  return (
    <Section title={t('widgets.approvals')} plain>
      {data.approvals.slice(0, 3).map((approval) => (
        <ApprovalCard key={approval.id} approval={approval} />
      ))}
    </Section>
  );
}

function Goals({ data }: { data: Dashboard }) {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <Frame
      id="goals"
      href="/activity?view=goals"
      empty={data.goals.length === 0 && t('widgets.noGoals')}
    >
      {withDividers(
        data.goals.map((goal) => (
          <Pressable
            key={goal.id}
            accessibilityRole="button"
            onPress={() => router.push({ pathname: '/goals/[id]', params: { id: goal.id } })}
            style={({ pressed }) => [styles.goal, pressed && styles.pressed]}
          >
            <Text variant="callout" numberOfLines={2} style={styles.medium}>
              {goal.objective}
            </Text>
            <ProgressBar value={goal.progress} label={goal.objective} />
            <Text variant="caption" tone="muted">
              {t(`goals.status.${goal.status}`)}
            </Text>
          </Pressable>
        )),
      )}
    </Frame>
  );
}

function Reminders({ data }: { data: Dashboard }) {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <Frame
      id="reminders"
      href="/activity?view=automations"
      empty={data.reminders.length === 0 && t('widgets.noReminders')}
    >
      {withDividers(
        data.reminders.map((item) => (
          <Row
            key={item.id}
            icon={Bell}
            title={item.name}
            subtitle={item.nextRunAt && formatMoment(item.nextRunAt)}
            onPress={() => router.push({ pathname: '/automations/[id]', params: { id: item.id } })}
          />
        )),
      )}
    </Frame>
  );
}

/** A thing to do, with the box that completes it. */
export function TodoRow({ todo, onPress }: { todo: Todo; onPress?: () => void }) {
  const { t } = useTranslation();
  const update = useAction(API.updateTodo, {
    refreshes: [API.listTodos, API.getDashboard, API.listProjects],
  });
  // The box answers at once, before the server does.
  const done = update.isPending
    ? update.variables.body.completed === true
    : todo.completedAt !== null;
  const late = !done && todo.dueAt !== null && isPast(todo.dueAt);
  return (
    <View style={styles.todo}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={todo.title}
        accessibilityState={{ checked: done }}
        hitSlop={10}
        onPress={() => {
          tap();
          update.mutate({ params: { id: todo.id }, body: { completed: !done } });
        }}
      >
        {done ? (
          <CircleCheckBig size={23} color={colors.success} />
        ) : (
          <Circle size={23} color={todo.priority === 'high' ? colors.warning : colors.faint} />
        )}
      </Pressable>
      <Pressable
        accessibilityRole={onPress ? 'button' : undefined}
        onPress={onPress}
        disabled={!onPress}
        style={styles.grow}
      >
        <Text variant="callout" style={[styles.medium, done && styles.done]} numberOfLines={3}>
          {todo.title}
        </Text>
        {todo.dueAt && (
          <Text variant="caption" tone={late ? 'warning' : 'muted'}>
            {t(late ? 'todos.late' : 'todos.due', { when: formatMoment(todo.dueAt) })}
          </Text>
        )}
      </Pressable>
    </View>
  );
}

function Todos({ data }: { data: Dashboard }) {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <Frame
      id="todos"
      href="/activity?view=todos"
      empty={data.todos.length === 0 && t('widgets.noTodos')}
    >
      {withDividers(
        data.todos.map((todo) => (
          <TodoRow
            key={todo.id}
            todo={todo}
            onPress={() => router.push({ pathname: '/todos/[id]', params: { id: todo.id } })}
          />
        )),
      )}
    </Frame>
  );
}

function Conversations({ data }: { data: Dashboard }) {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <Frame
      id="conversations"
      href="/chats"
      empty={data.conversations.length === 0 && t('widgets.noConversations')}
    >
      {withDividers(
        data.conversations.map((item) => (
          <Row
            key={item.id}
            leading={<AgentIcon agentId={item.agentId} size={36} />}
            title={item.title ?? t('chat.untitled')}
            subtitle={item.lastMessagePreview}
            lines={1}
            trailing={
              <Text variant="caption" tone="faint">
                {formatAgo(item.lastMessageAt ?? item.createdAt)}
              </Text>
            }
            onPress={() => router.push({ pathname: '/chat/[id]', params: { id: item.id } })}
          />
        )),
      )}
    </Frame>
  );
}

function Figure({ value, label, tone }: { value: string; label: string; tone?: 'success' }) {
  return (
    <View style={styles.grow}>
      <Text variant="figure" tone={tone ?? 'text'} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text variant="caption" tone="muted">
        {label}
      </Text>
    </View>
  );
}

function Memories({ data }: { data: Dashboard }) {
  const { t } = useTranslation();
  return (
    <Frame id="memory" href="/memory" empty={data.memoryCount === 0 && t('widgets.noMemories')}>
      <View style={styles.box}>
        <Text variant="caption" tone="muted">
          {t('widgets.memories', { count: data.memoryCount })}
        </Text>
        {data.memories.slice(0, 3).map((memory) => (
          <Text key={memory.id} variant="callout" numberOfLines={2}>
            {memory.content}
          </Text>
        ))}
      </View>
    </Frame>
  );
}

function Finance({ data }: { data: Dashboard }) {
  const { t } = useTranslation();
  const { finance } = data;
  return (
    <Frame id="finance" href="/finance" empty={!finance && t('widgets.noFinance')}>
      {finance && (
        <View style={[styles.box, styles.figures]}>
          <Figure
            value={formatMoney(finance.incomeCents, finance.currency)}
            label={t('widgets.income')}
            tone="success"
          />
          <Figure
            value={formatMoney(finance.expenseCents, finance.currency)}
            label={t('widgets.expenses')}
          />
        </View>
      )}
    </Frame>
  );
}

export function UsageMeters({ usage }: { usage: Dashboard['usage'] }) {
  const { t } = useTranslation();
  const { tokens, voiceSeconds } = usage;
  const minutes = (seconds: number) => formatNumber(Math.round(seconds / 60));
  return (
    <>
      <Meter
        label={t('widgets.tokens')}
        detail={t('widgets.tokensOf', {
          used: formatNumber(tokens.used),
          limit: formatNumber(tokens.limit),
        })}
        value={tokens.limit ? tokens.used / tokens.limit : 0}
      />
      <Meter
        label={t('widgets.voice')}
        detail={t('widgets.minutesOf', {
          used: minutes(voiceSeconds.used),
          limit: minutes(voiceSeconds.limit),
        })}
        value={voiceSeconds.limit ? voiceSeconds.used / voiceSeconds.limit : 0}
      />
    </>
  );
}

function Meter({ label, detail, value }: { label: string; detail: string; value: number }) {
  return (
    <View style={styles.meter}>
      <View style={styles.meterHead}>
        <Text variant="callout" style={styles.medium}>
          {label}
        </Text>
        <Text variant="caption" tone="muted">
          {detail}
        </Text>
      </View>
      <ProgressBar value={value} label={`${label}: ${detail}`} />
    </View>
  );
}

function Usage({ data }: { data: Dashboard }) {
  const { t } = useTranslation();
  return (
    <Section title={t('widgets.usage')} plain>
      <Card>
        <UsageMeters usage={data.usage} />
      </Card>
    </Section>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  medium: { fontWeight: '500' },
  pressed: { backgroundColor: colors.pressed },
  goal: { gap: space.sm, padding: space.lg },
  todo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 54,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  done: { color: colors.faint, textDecorationLine: 'line-through' },
  box: { padding: space.lg, gap: space.sm },
  figures: { flexDirection: 'row', gap: space.lg },
  meter: { gap: space.sm },
  meterHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
});
