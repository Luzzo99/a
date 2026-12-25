import { FINISHED_GOAL_STATUSES, type Goal } from '@jarvis/types';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from '@/i18n';
import { formatAgo } from '@/i18n/format';
import { space } from '@/theme';
import { Card, Chip, ProgressBar } from './surface';
import { Text } from './text';

/** A goal and how far it is. It opens its page. */
export function GoalCard({ goal }: { goal: Goal }) {
  const { t } = useTranslation();
  const router = useRouter();
  const finished = FINISHED_GOAL_STATUSES.has(goal.status);
  return (
    <Card onPress={() => router.push({ pathname: '/goals/[id]', params: { id: goal.id } })}>
      <Text variant="callout" numberOfLines={3} style={styles.objective}>
        {goal.objective}
      </Text>
      {!finished && <ProgressBar value={goal.progress} label={goal.objective} />}
      <View style={styles.state}>
        <Chip
          label={t(`goals.status.${goal.status}`)}
          tone={
            goal.status.startsWith('awaiting')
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
}

const styles = StyleSheet.create({
  objective: { fontWeight: '500' },
  state: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    columnGap: space.md,
  },
});
