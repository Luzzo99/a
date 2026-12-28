import { API, FINISHED_GOAL_STATUSES, type AutonomyMode, type GoalStep } from '@jarvis/types';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  Ban,
  Circle,
  CircleAlert,
  CircleCheck,
  Flag,
  Hourglass,
  MessageSquare,
  RotateCw,
  SkipForward,
  type LucideIcon,
} from '@/components/icons';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { ApprovalCard } from '@/components/approval-card';
import { Button, IconButton } from '@/components/button';
import { Loaded } from '@/components/feedback';
import { Field, Labelled, Segmented } from '@/components/form';
import { Markdown } from '@/components/markdown';
import { SaveAnswer } from '@/components/save-answer';
import { Header, Screen, useBack } from '@/components/screen';
import { Sources } from '@/components/sources';
import { Card, ProgressBar, Section, Sign } from '@/components/surface';
import { Text } from '@/components/text';
import { useShownHere } from '@/hooks/use-shown-here';
import { useTranslation } from '@/i18n';
import { useStandalone } from '@/services/capabilities';
import { useAction, useApi } from '@/services/query';
import { reportAnswer } from '@/services/reports';
import { useSettings } from '@/services/settings';
import { confirm } from '@/stores/feedback';
import { colors, space } from '@/theme';

export default function Goal() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return id === 'new' ? <NewGoal /> : <GoalDetail id={id} />;
}

function NewGoal() {
  const { t } = useTranslation();
  const router = useRouter();
  const settings = useSettings();
  const [objective, setObjective] = useState('');
  const [mode, setMode] = useState<AutonomyMode | null>(null);
  const chosen = mode ?? settings.autonomyMode;
  const create = useAction(API.createGoal, {
    refreshes: [API.listGoals, API.getDashboard],
    onSuccess: ({ id }) => router.replace({ pathname: '/goals/[id]', params: { id } }),
  });
  return (
    <Screen
      form
      header={<Header back="close" title={t('goals.new')} />}
      footer={
        <Button
          kind="primary"
          label={t('goals.start')}
          busy={create.isPending}
          disabled={objective.trim().length < 5}
          onPress={() => create.mutate({ body: { objective, mode: chosen } })}
        />
      }
    >
      <Text tone="muted">{t('goals.newText')}</Text>
      <Field
        label={t('goals.objective')}
        placeholder={t('goals.example')}
        value={objective}
        onChangeText={setObjective}
        multiline
        maxLength={4_000}
        autoFocus
      />
      <Labelled label={t('autonomy.title')}>
        <Segmented
          label={t('autonomy.title')}
          value={chosen}
          onChange={setMode}
          options={(['manual', 'assisted', 'autonomous'] as const).map((value) => ({
            value,
            label: t(`autonomy.${value}`),
          }))}
        />
        <Text variant="caption" tone="faint">
          {t(`autonomy.${chosen}Text`)}
        </Text>
      </Labelled>
    </Screen>
  );
}

function GoalDetail({ id }: { id: string }) {
  const { t } = useTranslation();
  // A report has to reach somebody.
  const canReport = !useStandalone();
  const router = useRouter();
  const goBack = useBack();
  const params = { id };
  const goal = useApi(API.getGoal, { params });
  useShownHere(({ data }) => data.goalId === id);
  const refreshes = [API.getGoal, API.listGoals, API.getDashboard, API.listApprovals];
  const decide = useAction(API.decidePlan, { refreshes });
  const cancel = useAction(API.cancelGoal, { refreshes });
  const resume = useAction(API.resumeGoal, { refreshes });
  const askCancel = async () => {
    const agreed = await confirm({
      title: t('goals.cancelTitle'),
      message: t('goals.cancelText'),
      action: t('goals.cancel'),
      destructive: true,
    });
    if (agreed) cancel.mutate({ params });
  };
  return (
    <Screen
      header={<Header title={t('goals.one')} />}
      onRefresh={() => void goal.refetch()}
      refreshing={goal.isRefetching && !goal.isFetchedAfterMount}
    >
      <Loaded query={goal}>
        {(data) => {
          const finished = FINISHED_GOAL_STATUSES.has(data.status);
          return (
            <>
              <View style={styles.head}>
                <Text variant="title" selectable>
                  {data.objective}
                </Text>
                <Text variant="callout" tone={data.status === 'failed' ? 'danger' : 'cyan'}>
                  {t(`goals.status.${data.status}`)}
                </Text>
                {!finished && <ProgressBar value={data.progress} label={data.objective} />}
              </View>
              {data.approvals
                .filter((approval) => approval.status === 'pending')
                .map((approval) => (
                  <ApprovalCard key={approval.id} approval={approval} />
                ))}
              {data.result && (
                <Section
                  title={t('goals.result')}
                  plain
                  action={
                    <>
                      <SaveAnswer kind="goal" id={data.id} />
                      {canReport && (
                        <IconButton
                          icon={Flag}
                          size={17}
                          color={colors.faint}
                          label={t('report.action')}
                          onPress={() => void reportAnswer('goal', data.id)}
                        />
                      )}
                    </>
                  }
                >
                  <Card>
                    <Markdown text={data.result} citations={data.citations} at={data.finishedAt} />
                  </Card>
                  <Sources text={data.result} citations={data.citations} />
                </Section>
              )}
              {data.error && (
                <Text tone="danger" role="alert">
                  {data.error}
                </Text>
              )}
              {data.steps.length > 0 && (
                <Section title={t('goals.steps')} plain>
                  <View style={styles.steps}>
                    {data.steps.map((step) => (
                      <Step key={step.id} step={step} />
                    ))}
                  </View>
                </Section>
              )}
              {data.status === 'awaiting_plan_approval' && (
                <View style={styles.actions}>
                  <Button
                    label={t('goals.reject')}
                    disabled={decide.isPending}
                    onPress={() => decide.mutate({ params, body: { decision: 'reject' } })}
                    style={styles.grow}
                  />
                  <Button
                    kind="primary"
                    label={t('goals.approvePlan')}
                    busy={decide.isPending}
                    onPress={() => decide.mutate({ params, body: { decision: 'approve' } })}
                    style={styles.grow}
                  />
                </View>
              )}
              {finished && data.status !== 'completed' && (
                <View style={styles.resume}>
                  <Button
                    kind="primary"
                    icon={RotateCw}
                    label={t('goals.resume')}
                    busy={resume.isPending}
                    onPress={() => resume.mutate({ params })}
                  />
                  <Text variant="caption" tone="faint">
                    {t('goals.resumeText')}
                  </Text>
                </View>
              )}
              {data.conversationId && (
                <Button
                  icon={MessageSquare}
                  label={t('goals.openChat')}
                  onPress={() =>
                    router.push({ pathname: '/chat/[id]', params: { id: data.conversationId! } })
                  }
                />
              )}
              {finished ? (
                <Button kind="ghost" label={t('common.back')} onPress={goBack} />
              ) : (
                data.status !== 'awaiting_plan_approval' && (
                  <Button
                    kind="danger"
                    label={t('goals.cancel')}
                    busy={cancel.isPending}
                    onPress={() => void askCancel()}
                  />
                )
              )}
            </>
          );
        }}
      </Loaded>
    </Screen>
  );
}

const ICONS: Record<Exclude<GoalStep['status'], 'running'>, [LucideIcon, string]> = {
  pending: [Circle, colors.faint],
  awaiting_approval: [Hourglass, colors.warning],
  completed: [CircleCheck, colors.success],
  failed: [CircleAlert, colors.danger],
  skipped: [SkipForward, colors.faint],
  cancelled: [Ban, colors.faint],
};

function Step({ step }: { step: GoalStep }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const agents = useApi(API.listAgents).data?.items;
  const agent = agents?.find((item) => item.id === step.agentId)?.name ?? step.agentId;
  const [Icon, color] = step.status === 'running' ? [null, ''] : ICONS[step.status];
  const details = step.output ?? step.error;
  return (
    <Card style={styles.step}>
      <Pressable
        accessibilityRole="button"
        aria-expanded={open}
        onPress={() => setOpen(!open)}
        style={styles.stepHead}
      >
        {Icon ? (
          <Sign icon={Icon} color={color} label={t(`goals.step.${step.status}`)} />
        ) : (
          <ActivityIndicator color={colors.cyan} accessibilityLabel={t('goals.step.running')} />
        )}
        <View style={styles.grow}>
          <Text variant="callout" style={styles.medium}>
            {step.title}
          </Text>
          <Text variant="caption" tone="muted">
            {agent}
            {step.attempts > 1 ? ` · ${t('goals.attempts', { count: step.attempts })}` : ''}
          </Text>
        </View>
      </Pressable>
      {open && (
        <View style={styles.stepBody}>
          <Text variant="caption" tone="faint">
            {t('goals.criteria', { text: step.successCriteria })}
          </Text>
          {details && <Markdown text={details} />}
          {step.verification && !step.verification.passed && (
            <Text variant="caption" tone="warning">
              {t('goals.issues', { text: step.verification.issues.join('; ') })}
            </Text>
          )}
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  medium: { fontWeight: '500' },
  head: { gap: space.md },
  steps: { gap: space.sm },
  step: { padding: 0, gap: 0 },
  stepHead: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg },
  stepBody: { gap: space.md, padding: space.lg, paddingTop: 0 },
  actions: { flexDirection: 'row', gap: space.md },
  resume: { gap: space.sm },
});
