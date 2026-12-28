import { API, type Computer, type ComputerOperations } from '@jarvis/types';
import { useLocalSearchParams } from 'expo-router';
import { Ban, Check, Pencil, SearchX, ShieldAlert, ShieldCheck, Unplug } from '@/components/icons';
import { StyleSheet, View } from 'react-native';
import { Button, IconButton } from '@/components/button';
import { Empty, Loaded } from '@/components/feedback';
import { Header, Screen, useBack } from '@/components/screen';
import { Card, Divider, Row, Section, Sign } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { formatAgo } from '@/i18n/format';
import { useAction, useApi } from '@/services/query';
import { confirm, prompt } from '@/stores/feedback';
import { colors, space } from '@/theme';

const OPERATIONS = [
  'write',
  'commands',
  'claude',
  'push',
] as const satisfies (keyof ComputerOperations)[];

export default function ComputerPage() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const computers = useApi(API.listComputers);
  const computer = computers.data?.items.find((item) => item.id === id);
  if (computer) return <Details computer={computer} />;
  return (
    <Screen header={<Header />}>
      <Loaded query={computers}>
        {() => <Empty icon={SearchX} title={t('errors.codes.not_found')} />}
      </Loaded>
    </Screen>
  );
}

/** What JARVIS can do on a computer. It is decided there: from here it can only be read. */
function Details({ computer }: { computer: Computer }) {
  const { t } = useTranslation();
  const goBack = useBack();
  const { id, name, online, lastSeenAt, profile } = computer;
  const { programs, folders, operations, isolated, account } = profile;
  const params = { id };
  const rename = useAction(API.renameComputer, { refreshes: [API.listComputers] });
  const remove = useAction(API.removeComputer, {
    refreshes: [API.listComputers, API.listComputerTasks, API.listIntegrations, API.listTools],
    onSuccess: goBack,
  });
  const askName = async () => {
    const next = await prompt({
      title: t('computers.rename'),
      action: t('common.save'),
      initial: name,
      placeholder: t('computers.name'),
    });
    if (next) rename.mutate({ params, body: { name: next.slice(0, 60) } });
  };
  const askRemove = async () => {
    const agreed = await confirm({
      title: t('computers.unlink'),
      message: t('computers.unlinkText', { name }),
      action: t('computers.unlink'),
      destructive: true,
    });
    if (agreed) remove.mutate({ params });
  };
  const known = [
    [t('computers.terminal'), programs.shell],
    ['Git', programs.git],
    ['Claude Code', programs.claude],
    ['Node.js', programs.node],
    ['Python', programs.python],
    ['.NET', programs.dotnet],
  ] as const;
  const Shield = isolated ? ShieldCheck : ShieldAlert;
  return (
    <Screen
      header={
        <Header
          title={name}
          subtitle={
            online || !lastSeenAt
              ? t(online ? 'computers.online' : 'computers.offline')
              : t('computers.seen', { when: formatAgo(lastSeenAt) })
          }
          actions={
            <IconButton
              icon={Pencil}
              size={20}
              label={t('computers.rename')}
              onPress={() => void askName()}
            />
          }
        />
      }
    >
      <Card style={styles.shield}>
        <Shield size={22} color={isolated ? colors.success : colors.warning} />
        <Text variant="callout" style={styles.grow}>
          {t(isolated ? 'computers.isolated' : 'computers.notIsolated', { account })}
        </Text>
      </Card>
      <Section title={t('computers.folders')} plain={folders.length === 0}>
        {folders.length === 0 ? (
          <Text variant="callout" tone="muted">
            {t('computers.noFolders')}
          </Text>
        ) : (
          folders.map(({ path, access }, index) => (
            <View key={path}>
              {index > 0 && <Divider />}
              <Row title={path} subtitle={t(`computers.access.${access}`)} lines={3} />
            </View>
          ))
        )}
      </Section>
      <Section title={t('computers.operations')}>
        {OPERATIONS.map((operation, index) => (
          <View key={operation}>
            {index > 0 && <Divider />}
            <Row
              title={t(`computers.operation.${operation}`)}
              trailing={
                <Sign
                  icon={operations[operation] ? Check : Ban}
                  color={operations[operation] ? colors.success : colors.faint}
                  label={t(operations[operation] ? 'computers.allowed' : 'computers.notAllowed')}
                />
              }
            />
          </View>
        ))}
      </Section>
      <Text variant="caption" tone="faint">
        {t('computers.rules')}
      </Text>
      <Section title={t('computers.programs')}>
        {known.map(([program, version], index) => (
          <View key={program}>
            {index > 0 && <Divider />}
            <Row
              title={program}
              subtitle={
                program === 'Claude Code' && version && !programs.claudeReady
                  ? t('computers.claudeNotReady')
                  : (version ?? t('computers.missing'))
              }
              lines={3}
            />
          </View>
        ))}
      </Section>
      <Button
        kind="danger"
        icon={Unplug}
        label={t('computers.unlink')}
        busy={remove.isPending}
        onPress={() => void askRemove()}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  shield: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  grow: { flex: 1, minWidth: 0 },
});
