import { API, type Approval, type Goal } from '@jarvis/types';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from '@/i18n';
import { useManners } from '@/services/manners';
import { useApi } from '@/services/query';
import { space } from '@/theme';
import { ApprovalCard } from './approval-card';
import { GoalCard } from './goal-card';
import { Text } from './text';

/** What a conversation has started and is not over. */
export interface Underway {
  goals: Goal[];
  approvals: Approval[];
  /** The answer being written has stopped for one of the approvals. */
  stopped: boolean;
}

/** `asks` tells that something waits for the user. */
export function useUnderway(id: string | null, stopped: boolean): Underway & { asks: boolean } {
  const pending = useApi(API.listApprovals, { query: { status: 'pending' } }).data?.items ?? [];
  const active = useApi(API.listGoals, { query: { active: true } }).data?.items ?? [];
  const isHere = ({ conversationId }: { conversationId: string | null }) =>
    id !== null && conversationId === id;
  const goals = active.filter(isHere);
  const approvals = pending.filter(isHere);
  const asks =
    stopped ||
    approvals.length > 0 ||
    goals.some(({ status }) => status === 'awaiting_plan_approval');
  return { goals, approvals, stopped, asks };
}

/** The goals that go on by themselves, and what waits for the user. `said`: the page says so already. */
export function Going({ goals, approvals, stopped, said }: Underway & { said?: boolean }) {
  const { t } = useTranslation();
  const manners = useManners();
  return (
    <View style={styles.going}>
      {goals.map((goal) => (
        <GoalCard key={goal.id} goal={goal} />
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
