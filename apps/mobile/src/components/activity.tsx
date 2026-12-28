import { API, type Activity } from '@jarvis/types';
import { useRouter } from 'expo-router';
import { Monitor, Square, Target } from '@/components/icons';
import { Pressable, StyleSheet, View } from 'react-native';
import { useTranslation } from '@/i18n';
import { formatAgo } from '@/i18n/format';
import { useAction } from '@/services/query';
import { showToast } from '@/stores/feedback';
import { colors, radius, space } from '@/theme';
import { AgentIcon } from './agent-icon';
import { Button, IconButton } from './button';
import { ProgressBar } from './surface';
import { Text } from './text';

const refreshes = [
  API.getDashboard,
  API.listActivities,
  API.listGoals,
  API.getGoal,
  API.listConversations,
  API.listComputerTasks,
];

const TONES = {
  working: 'cyan',
  waiting: 'warning',
  done: 'faint',
  partial: 'warning',
  failed: 'danger',
  denied: 'muted',
  stopped: 'muted',
} as const satisfies Record<Activity['status'], string>;

/** The page where an activity can be followed, if it has one. */
function useOpen({ kind, id, goalId, conversationId }: Activity): (() => void) | undefined {
  const router = useRouter();
  if (kind === 'goal' || goalId) {
    return () => router.push({ pathname: '/goals/[id]', params: { id: goalId ?? id } });
  }
  if (kind === 'computer') {
    return () => router.push({ pathname: '/computers/tasks/[id]', params: { id } });
  }
  if (!conversationId) return undefined;
  return () => router.push({ pathname: '/chat/[id]', params: { id: conversationId } });
}

function Sign({ activity: { kind, agentId } }: { activity: Activity }) {
  const Icon = kind === 'computer' ? Monitor : Target;
  if (kind === 'answer' || kind === 'action')
    return <AgentIcon agentId={agentId ?? ''} size={34} />;
  return (
    <View style={styles.icon}>
      <Icon size={17} color={colors.cyan} />
    </View>
  );
}

/** Something that JARVIS is doing now, with the button that stops it. */
export function RunningActivity({ activity }: { activity: Activity }) {
  const { t } = useTranslation();
  const open = useOpen(activity);
  const answer = useAction(API.cancelRun, { refreshes });
  const goal = useAction(API.cancelGoal, { refreshes });
  const task = useAction(API.stopComputerTask, { refreshes });
  const stop = activity.kind === 'goal' ? goal : activity.kind === 'computer' ? task : answer;
  const words = [
    ...(activity.intent ? [t(`activity.intent.${activity.intent}`)] : []),
    t(`activities.status.${activity.status}`),
    formatAgo(activity.startedAt),
  ];
  return (
    <View style={styles.running}>
      <Pressable
        accessibilityRole="button"
        disabled={!open}
        onPress={open}
        style={({ pressed }) => [styles.open, pressed && styles.pressed]}
      >
        <Sign activity={activity} />
        <View style={styles.words}>
          <Text variant="callout" numberOfLines={2} style={styles.title}>
            {activity.title}
          </Text>
          {activity.detail ? (
            <Text variant="caption" tone="muted" numberOfLines={2}>
              {activity.detail}
            </Text>
          ) : null}
          {activity.progress !== null && (
            <View style={styles.progress}>
              <ProgressBar value={activity.progress} label={activity.title} />
            </View>
          )}
          <Text variant="caption" tone={TONES[activity.status]}>
            {words.join(' · ')}
          </Text>
        </View>
      </Pressable>
      <IconButton
        icon={Square}
        size={15}
        color={colors.danger}
        label={t('activities.stop', { title: activity.title })}
        disabled={stop.isPending}
        onPress={() => stop.mutate({ params: { id: activity.id } })}
        style={styles.stop}
      />
    </View>
  );
}

/** Something that is over, as a point of a line that goes back in time. */
export function PastActivity({ activity, last }: { activity: Activity; last: boolean }) {
  const { t } = useTranslation();
  const open = useOpen(activity);
  const { kind, status, finishedAt, startedAt } = activity;
  const words = [
    ...(kind === 'goal' ? [t('goals.one')] : kind === 'computer' ? [t('activities.computer')] : []),
    t(`activities.status.${status}`),
    formatAgo(finishedAt ?? startedAt),
  ];
  return (
    <Pressable
      accessibilityRole="button"
      disabled={!open}
      onPress={open}
      style={({ pressed }) => [styles.past, pressed && styles.pressed]}
    >
      <View style={styles.time}>
        <Sign activity={activity} />
        {!last && <View style={styles.line} />}
      </View>
      <View style={[styles.words, styles.pastWords]}>
        <Text variant="callout" numberOfLines={2} style={styles.title}>
          {activity.title}
        </Text>
        <Text variant="caption" tone={status === 'done' ? 'muted' : TONES[status]}>
          {words.join(' · ')}
        </Text>
      </View>
    </Pressable>
  );
}

/** Everything ends at once, without asking: who presses it may be in a hurry. */
export function StopAll() {
  const { t } = useTranslation();
  const stop = useAction(API.stopActivities, {
    refreshes,
    onSuccess: ({ stopped }) =>
      showToast(stopped ? t('activities.stopped', { count: stopped }) : t('activities.none')),
  });
  return (
    <Button
      small
      kind="danger"
      icon={Square}
      label={t('activities.stopAll')}
      busy={stop.isPending}
      onPress={() => stop.mutate({})}
    />
  );
}

const styles = StyleSheet.create({
  running: { flexDirection: 'row', alignItems: 'center', paddingRight: space.md },
  open: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    gap: space.md,
    paddingLeft: space.lg,
    paddingRight: space.sm,
    paddingVertical: space.md,
  },
  pressed: { backgroundColor: colors.pressed },
  icon: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    backgroundColor: colors.accentSoft,
  },
  words: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontWeight: '500' },
  progress: { paddingVertical: space.xs },
  stop: { backgroundColor: colors.dangerSoft },
  past: { flexDirection: 'row', gap: space.md, paddingHorizontal: space.lg },
  pastWords: { paddingVertical: space.md },
  time: { alignItems: 'center', paddingTop: space.md },
  line: { flex: 1, width: 1, marginTop: space.xs, backgroundColor: colors.lineStrong },
});
