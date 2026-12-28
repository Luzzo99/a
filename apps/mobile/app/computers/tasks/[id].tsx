import { API, type FileChange } from '@jarvis/types';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  CircleSlash,
  FilePlus,
  MessageSquare,
  Pencil,
  Square,
  Trash2,
  Undo2,
  type LucideIcon,
} from '@/components/icons';
import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Button } from '@/components/button';
import { Output } from '@/components/code';
import { Loaded } from '@/components/feedback';
import { Markdown } from '@/components/markdown';
import { Header, Screen } from '@/components/screen';
import { Card, Section, Sign } from '@/components/surface';
import { Text } from '@/components/text';
import { useShownHere } from '@/hooks/use-shown-here';
import { useTask, type FollowedTask } from '@/hooks/use-task';
import { useTranslation } from '@/i18n';
import { formatMoment } from '@/i18n/format';
import { stateOf } from '@/services/computers';
import { useAction } from '@/services/query';
import { confirm, showToast } from '@/stores/feedback';
import { colors, space } from '@/theme';

const TONES = {
  working: 'cyan',
  waiting: 'warning',
  done: 'success',
  partial: 'warning',
  failed: 'danger',
  denied: 'muted',
  stopped: 'muted',
} as const;

/** What JARVIS is doing on a computer, or did there. */
export default function TaskPage() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const task = useTask(id);
  useShownHere(({ data }) => data.taskId === id);
  return (
    <Screen
      header={<Header title={t('activities.computer')} subtitle={task.data?.task.computerName} />}
    >
      <Loaded query={task}>{(data) => <Task {...data} onUndone={task.refetch} />}</Loaded>
    </Screen>
  );
}

function Task({ task, output, onUndone }: FollowedTask & { onUndone: () => void }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { id, kind, result, conversationId } = task;
  const params = { id };
  const refreshes = [API.listComputerTasks, API.getDashboard, API.listActivities];
  const stop = useAction(API.stopComputerTask, { refreshes });
  const undo = useAction(API.undoComputerTask, {
    refreshes,
    onSuccess: ({ restored }) => {
      showToast(t('computers.restored', { count: restored.length }), { tone: 'success' });
      onUndone();
    },
  });
  const askUndo = async () => {
    const agreed = await confirm({
      title: t('computers.undo'),
      message: t('computers.undoText'),
      action: t('computers.undo'),
      destructive: true,
    });
    if (agreed) undo.mutate({ params });
  };
  const state = stateOf(task);
  const isRunning = state === 'working';
  const written = output || (kind === 'command' ? (result?.text ?? '') : '');
  const words = [
    t(task.undone ? 'computers.undone' : `activities.status.${state}`),
    ...(result?.exitCode ? [t('computers.exitCode', { code: result.exitCode })] : []),
    formatMoment(task.finishedAt ?? task.createdAt),
  ];
  return (
    <>
      <View style={styles.head}>
        <Text variant="title" selectable>
          {task.title}
        </Text>
        <Text variant="callout" tone={task.undone ? 'muted' : TONES[state]}>
          {words.join(' · ')}
        </Text>
        <Text variant="caption" tone="muted" selectable>
          {task.folder}
        </Text>
      </View>
      {isRunning && (
        <View style={styles.step}>
          <ActivityIndicator
            size={16}
            color={colors.cyan}
            accessibilityLabel={t('activity.running')}
          />
          <Text variant="callout" style={styles.grow} aria-live="polite">
            {task.step ?? t('computers.starting')}
          </Text>
        </View>
      )}
      {task.error && (
        <Text tone="danger" role="alert">
          {task.error}
        </Text>
      )}
      {kind === 'code' && result?.text ? (
        <Section title={t('goals.result')} plain>
          <Card>
            <Markdown text={result.text} at={task.finishedAt} />
          </Card>
        </Section>
      ) : null}
      {result && result.changes.length > 0 && <Changes changes={result.changes} />}
      {result && result.refused.length > 0 && (
        <Section title={t('computers.refused')} text={t('computers.refusedText')} plain>
          <Card style={styles.list}>
            {result.refused.map((reason, index) => (
              <View key={index} style={styles.line}>
                <CircleSlash size={16} color={colors.warning} />
                <Text variant="caption" style={styles.grow} selectable>
                  {reason}
                </Text>
              </View>
            ))}
          </Card>
        </Section>
      )}
      {written.trim() !== '' && (
        <Section title={t('computers.output')} plain>
          <Output text={written} label={t('computers.output')} />
        </Section>
      )}
      {isRunning && (
        <Button
          kind="danger"
          icon={Square}
          label={t('computers.stop')}
          busy={stop.isPending}
          onPress={() => stop.mutate({ params })}
        />
      )}
      {result?.undoable && !task.undone && (
        <Button
          icon={Undo2}
          label={t('computers.undo')}
          busy={undo.isPending}
          onPress={() => void askUndo()}
        />
      )}
      {conversationId && (
        <Button
          icon={MessageSquare}
          label={t('goals.openChat')}
          onPress={() => router.push({ pathname: '/chat/[id]', params: { id: conversationId } })}
        />
      )}
    </>
  );
}

const CHANGES: Record<FileChange['change'], [LucideIcon, string]> = {
  added: [FilePlus, colors.success],
  modified: [Pencil, colors.cyan],
  deleted: [Trash2, colors.danger],
};
/** The first ones say what kind of work it was. */
const AT_FIRST = 12;

function Changes({ changes }: { changes: FileChange[] }) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const shown = all ? changes : changes.slice(0, AT_FIRST);
  return (
    <Section title={t('computers.changes')} plain>
      <Card style={styles.list}>
        {shown.map(({ path, change, added, removed }) => {
          const [icon, color] = CHANGES[change];
          return (
            <View key={path} style={styles.line}>
              <Sign icon={icon} size={16} color={color} label={t(`computers.change.${change}`)} />
              <Text variant="caption" style={styles.grow} selectable>
                {path}
              </Text>
              <Text variant="caption" tone="muted" style={styles.counts}>
                {[added && `+${added}`, removed && `−${removed}`].filter(Boolean).join(' ')}
              </Text>
            </View>
          );
        })}
        {shown.length < changes.length && (
          <Button
            small
            kind="ghost"
            label={t('computers.allChanges', { count: changes.length })}
            onPress={() => setAll(true)}
          />
        )}
      </Card>
    </Section>
  );
}

const styles = StyleSheet.create({
  head: { gap: space.xs },
  step: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  grow: { flex: 1, minWidth: 0 },
  list: { gap: space.sm },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  counts: { fontVariant: ['tabular-nums'] },
});
