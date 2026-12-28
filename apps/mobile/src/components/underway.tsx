import { API, type Approval, type ComputerTask, type Goal } from '@jarvis/types';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from '@/i18n';
import { useStandalone } from '@/services/capabilities';
import { toActivity } from '@/services/computers';
import { useManners } from '@/services/manners';
import { useApi } from '@/services/query';
import { space } from '@/theme';
import { RunningActivity } from './activity';
import { ApprovalCard } from './approval-card';
import { GoalCard } from './goal-card';
import { Section } from './surface';
import { Text } from './text';

/** What a conversation has started and is not over. */
export interface Underway {
  goals: Goal[];
  tasks: ComputerTask[];
  approvals: Approval[];
  /** The answer being written has stopped for one of the approvals. */
  stopped: boolean;
}

/** `asks` tells that something waits for the user, `busy` that something goes on by itself. */
export function useUnderway(
  id: string | null,
  stopped: boolean,
): Underway & { asks: boolean; busy: boolean } {
  const pending = useApi(API.listApprovals, { query: { status: 'pending' } }).data?.items ?? [];
  const active = useApi(API.listGoals, { query: { active: true } }).data?.items ?? [];
  const working = useApi(
    API.listComputerTasks,
    { query: { active: true } },
    { enabled: !useStandalone() },
  );
  const isHere = ({ conversationId }: { conversationId: string | null }) =>
    id !== null && conversationId === id;
  const goals = active.filter(isHere);
  const tasks = (working.data?.items ?? []).filter(isHere);
  const approvals = pending.filter(isHere);
  const asks =
    stopped ||
    approvals.length > 0 ||
    goals.some(({ status }) => status === 'awaiting_plan_approval');
  return { goals, tasks, approvals, stopped, asks, busy: goals.length > 0 || tasks.length > 0 };
}

/**
 * The goals and the work on a computer that go on by themselves, and what waits for the user.
 * `said`: the page says so already.
 */
export function Going({ goals, tasks, approvals, stopped, said }: Underway & { said?: boolean }) {
  const { t } = useTranslation();
  const manners = useManners();
  return (
    <View style={styles.going}>
      {goals.map((goal) => (
        <GoalCard key={goal.id} goal={goal} />
      ))}
      {tasks.map((task) => (
        <Section key={task.id}>
          <RunningActivity activity={toActivity(task)} />
        </Section>
      ))}
      {!said && (stopped || approvals.length > 0) && (
        <Text variant="caption" tone="warning">
          {t('chat.waiting', manners)}
        </Text>
      )}
      {approvals.map((approval) => (
        <ApprovalCard key={approval.id} approval={approval} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({ going: { gap: space.md } });
