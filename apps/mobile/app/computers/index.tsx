import { API, type ComputerTask } from '@jarvis/types';
import { useRouter } from 'expo-router';
import { CodeXml, Monitor, Plus, Square, Terminal } from '@/components/icons';
import { View } from 'react-native';
import { RunningActivity } from '@/components/activity';
import { Button, IconButton } from '@/components/button';
import { Empty, Loaded } from '@/components/feedback';
import { InstallOnPc } from '@/components/install-on-pc';
import { Header, Screen } from '@/components/screen';
import { Chip, Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useShownHere } from '@/hooks/use-shown-here';
import { useTranslation } from '@/i18n';
import { formatAgo } from '@/i18n/format';
import { useStandalone } from '@/services/capabilities';
import { nameOf, stateOf, toActivity } from '@/services/computers';
import { useAction, useApi, usePages } from '@/services/query';
import { showToast } from '@/stores/feedback';

export default function ComputersPage() {
  return useStandalone() ? <InstallOnPc /> : <Computers />;
}

/** The computers where JARVIS works, and what it does there. */
function Computers() {
  const { t } = useTranslation();
  const router = useRouter();
  const computers = useApi(API.listComputers);
  const link = () => router.push('/computers/link');
  useShownHere(({ data }) => data.screen === 'computers' && !data.taskId);
  return (
    <Screen
      header={
        <Header
          title={t('computers.title')}
          actions={<IconButton icon={Plus} label={t('computers.link')} onPress={link} size={25} />}
        />
      }
      onRefresh={() => void computers.refetch()}
      refreshing={computers.isRefetching && !computers.isFetchedAfterMount}
    >
      <Loaded query={computers}>
        {({ items }) =>
          items.length === 0 ? (
            <Empty
              icon={Monitor}
              title={t('computers.empty')}
              text={t('computers.emptyText')}
              action={<Button kind="primary" label={t('computers.link')} onPress={link} />}
            />
          ) : (
            <>
              <Section>
                {items.map((computer, index) => (
                  <View key={computer.id}>
                    {index > 0 && <Divider />}
                    <Row
                      icon={Monitor}
                      title={computer.name}
                      subtitle={
                        computer.online || !computer.lastSeenAt
                          ? computer.profile.system
                          : t('computers.seen', { when: formatAgo(computer.lastSeenAt) })
                      }
                      trailing={
                        <Chip
                          label={t(computer.online ? 'computers.online' : 'computers.offline')}
                          tone={computer.online ? 'success' : 'muted'}
                        />
                      }
                      onPress={() =>
                        router.push({ pathname: '/computers/[id]', params: { id: computer.id } })
                      }
                    />
                  </View>
                ))}
              </Section>
              <Running />
              <Past />
            </>
          )
        }
      </Loaded>
    </Screen>
  );
}

function Running() {
  const { t } = useTranslation();
  const active = useApi(API.listComputerTasks, { query: { active: true } });
  const stop = useAction(API.stopComputers, {
    refreshes: [API.listComputerTasks, API.getDashboard, API.listActivities],
    onSuccess: ({ stopped }) => showToast(t('computers.stopped', { count: stopped })),
  });
  const tasks = active.data?.items ?? [];
  if (tasks.length === 0) return null;
  return (
    <>
      <Section title={t('computers.running')}>
        {tasks.map((task, index) => (
          <View key={task.id}>
            {index > 0 && <Divider />}
            <RunningActivity activity={toActivity(task)} />
          </View>
        ))}
      </Section>
      <Button
        small
        kind="danger"
        icon={Square}
        label={t('activities.stopAll')}
        busy={stop.isPending}
        onPress={() => stop.mutate({})}
      />
    </>
  );
}

function Past() {
  const { t } = useTranslation();
  const tasks = usePages(API.listComputerTasks, { query: {} });
  const past = tasks.items.filter(({ finishedAt }) => finishedAt !== null);
  return (
    <Loaded query={tasks}>
      {() => (
        <>
          <Section title={t('computers.history')} plain={past.length === 0}>
            {past.length === 0 ? (
              <Text variant="callout" tone="muted">
                {t('computers.noHistory')}
              </Text>
            ) : (
              past.map((task, index) => (
                <View key={task.id}>
                  {index > 0 && <Divider />}
                  <PastTask task={task} />
                </View>
              ))
            )}
          </Section>
          {tasks.hasNextPage && (
            <Button
              small
              label={t('common.loadMore')}
              busy={tasks.isFetchingNextPage}
              onPress={() => void tasks.fetchNextPage()}
            />
          )}
        </>
      )}
    </Loaded>
  );
}

function PastTask({ task }: { task: ComputerTask }) {
  const { t } = useTranslation();
  const router = useRouter();
  const words = [
    nameOf(task.folder),
    t(task.undone ? 'computers.undone' : `activities.status.${stateOf(task)}`),
    formatAgo(task.finishedAt ?? task.createdAt),
  ];
  return (
    <Row
      icon={task.kind === 'code' ? CodeXml : Terminal}
      title={task.title}
      subtitle={words.join(' · ')}
      onPress={() => router.push({ pathname: '/computers/tasks/[id]', params: { id: task.id } })}
    />
  );
}
