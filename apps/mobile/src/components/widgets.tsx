import type { Dashboard, DashboardWidgetId } from '@jarvis/types';
import { useRouter, type Href } from 'expo-router';
import { Bell } from '@/components/icons';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useTranslation } from '@/i18n';
import { dayOf, formatAgo, formatMoment, formatMoney, formatNumber } from '@/i18n/format';
import { useNow } from '@/hooks/use-now';
import { isOver, useDays } from '@/services/agenda';
import { colors, space } from '@/theme';
import { PastActivity, RunningActivity, StopAll } from './activity';
import { AgentIcon } from './agent-icon';
import { ApprovalCard } from './approval-card';
import { ListenToDay, OrganizeDay, Timeline } from './agenda';
import { Loaded } from './feedback';
import { Figure, Figures } from './figure';
import { PushStatus } from './push-status';
import { Suggestions } from './suggestions';
import { Card, Divider, ProgressBar, Row, Section } from './surface';
import { Text } from './text';
import { TodoRow } from './todo';

/** A widget of the home screen, with its part of the data already read. */
export function Widget({ id, data }: { id: DashboardWidgetId; data: Dashboard }) {
  switch (id) {
    case 'approvals':
      return <Approvals data={data} />;
    case 'agenda':
      return <Today />;
    case 'suggestions':
      return <Suggestions />;
    case 'goals':
      return <Running data={data} />;
    case 'history':
      return <History data={data} />;
    case 'reminders':
      return <Reminders data={data} />;
    case 'todos':
      return <Todos data={data} />;
    case 'projects':
      return <Projects data={data} />;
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

/** The first ones say enough: the others are one press away. */
const MOST = 5;

/** What is still to come today or, when nothing is, tomorrow. */
function Today() {
  const { t } = useTranslation();
  const now = useNow();
  const agenda = useDays(dayOf(now), 2);
  const [today, tomorrow] = agenda.data?.days ?? [];
  if (!today || !tomorrow) {
    return (
      <Frame id="agenda" href="/agenda">
        <Loaded query={agenda}>{() => null}</Loaded>
      </Frame>
    );
  }
  const left = today.items.filter((item) => !isOver(item, now));
  const { date, items } = left.length > 0 ? { ...today, items: left } : tomorrow;
  const more = items.length - MOST;
  return (
    <View style={styles.withButtons}>
      <Frame id="agenda" href="/agenda" empty={items.length === 0 && t('widgets.noAgenda')}>
        {left.length === 0 && (
          <Text variant="caption" tone="muted" style={styles.aside}>
            {t('agenda.onlyTomorrow')}
          </Text>
        )}
        <Timeline date={date} items={items.slice(0, MOST)} now={left.length > 0 ? now : null} />
        {more > 0 && (
          <Text variant="caption" tone="muted" style={styles.aside}>
            {t('agenda.more', { count: more })}
          </Text>
        )}
      </Frame>
      <View style={styles.buttons}>
        <ListenToDay style={styles.button} />
        <OrganizeDay day={dayOf(now)} style={styles.button} />
      </View>
    </View>
  );
}

function Running({ data }: { data: Dashboard }) {
  const { t } = useTranslation();
  const { activities } = data;
  return (
    <View style={styles.withButtons}>
      <Frame
        id="goals"
        href="/activity?view=now"
        empty={activities.length === 0 && t('activities.none')}
      >
        {withDividers(
          activities.map((activity) => <RunningActivity key={activity.id} activity={activity} />),
        )}
      </Frame>
      {activities.length > 1 && <StopAll />}
    </View>
  );
}

function History({ data }: { data: Dashboard }) {
  const { t } = useTranslation();
  const { history } = data;
  return (
    <Frame
      id="history"
      href="/activity?view=now"
      empty={history.length === 0 && t('activities.noHistory')}
    >
      {history.map((activity, index) => (
        <PastActivity key={activity.id} activity={activity} last={index === history.length - 1} />
      ))}
    </Frame>
  );
}

function Projects({ data }: { data: Dashboard }) {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <Frame
      id="projects"
      href="/projects"
      empty={data.projects.length === 0 && t('widgets.noProjects')}
    >
      {withDividers(
        data.projects.map(({ id, name, openTodos, doneTodos }) => {
          const total = openTodos + doneTodos;
          return (
            <Pressable
              key={id}
              accessibilityRole="button"
              onPress={() => router.push({ pathname: '/projects/[id]', params: { id } })}
              style={({ pressed }) => [styles.project, pressed && styles.pressed]}
            >
              <View style={styles.meterHead}>
                <Text variant="callout" numberOfLines={2} style={[styles.medium, styles.shrink]}>
                  {name}
                </Text>
                <Text variant="caption" tone="muted">
                  {total === 0
                    ? t('projects.nothing')
                    : t('projects.progress', { done: doneTodos, total })}
                </Text>
              </View>
              {total > 0 && <ProgressBar value={doneTodos / total} label={name} />}
            </Pressable>
          );
        }),
      )}
    </Frame>
  );
}

function Reminders({ data }: { data: Dashboard }) {
  const { t } = useTranslation();
  const router = useRouter();
  const empty = data.reminders.length === 0;
  return (
    <>
      <Frame
        id="reminders"
        href="/activity?view=automations"
        empty={empty && t('widgets.noReminders')}
      >
        {withDividers(
          data.reminders.map((item) => (
            <Row
              key={item.id}
              icon={Bell}
              title={item.name}
              subtitle={item.nextRunAt && formatMoment(item.nextRunAt)}
              onPress={() =>
                router.push({ pathname: '/automations/[id]', params: { id: item.id } })
              }
            />
          )),
        )}
      </Frame>
      {!empty && <PushStatus forReminders />}
    </>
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
        <View style={styles.box}>
          <Figures>
            <Figure
              label={t('widgets.income')}
              value={formatMoney(finance.incomeCents, finance.currency)}
              tone="success"
            />
            <Figure
              label={t('widgets.expenses')}
              value={formatMoney(finance.expenseCents, finance.currency)}
            />
          </Figures>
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
      <ProgressBar limit value={value} label={`${label}: ${detail}`} />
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
  medium: { fontWeight: '500' },
  pressed: { backgroundColor: colors.pressed },
  shrink: { flexShrink: 1 },
  withButtons: { gap: space.md },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  button: { flexGrow: 1 },
  aside: { paddingHorizontal: space.lg, paddingVertical: space.md },
  project: { gap: space.sm, padding: space.lg },
  box: { padding: space.lg, gap: space.sm },
  meter: { gap: space.sm },
  meterHead: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    columnGap: space.md,
  },
});
