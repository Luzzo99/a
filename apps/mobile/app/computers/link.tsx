import { API } from '@jarvis/types';
import { useRouter } from 'expo-router';
import { useEffect, useEffectEvent, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Button } from '@/components/button';
import { Code } from '@/components/code';
import { Segmented } from '@/components/form';
import { Header, Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { useNow } from '@/hooks/use-now';
import { useTranslation } from '@/i18n';
import { formatTime } from '@/i18n/format';
import { canBeLinkedTo, linkingLines } from '@/services/computers';
import { useAction, useApi } from '@/services/query';
import { server } from '@/services/server';
import { showToast } from '@/stores/feedback';
import { colors, space } from '@/theme';

/** Gives a computer the right to work for JARVIS: a code read here has to be used there. */
export default function LinkComputer() {
  const { t } = useTranslation();
  const router = useRouter();
  const [system, setSystem] = useState<'windows' | 'unix'>('windows');
  const [known, setKnown] = useState<string[] | null>(null);
  const computers = useApi(API.listComputers).data?.items;
  const create = useAction(API.createComputerCode, {
    onSuccess: () => setKnown(computers?.map(({ id }) => id) ?? []),
  });
  const code = create.data;
  const now = useNow();
  const isOver = code !== undefined && Date.parse(code.expiresAt) <= now.getTime();

  const arrived = known && computers?.find(({ id }) => !known.includes(id));
  const onArrival = useEffectEvent((id: string, name: string) => {
    showToast(t('computers.linked', { name }), { tone: 'success' });
    router.replace({ pathname: '/computers/[id]', params: { id } });
  });
  useEffect(() => {
    if (arrived) onArrival(arrived.id, arrived.name);
  }, [arrived]);

  if (!canBeLinkedTo(server.url)) {
    return (
      <Screen header={<Header title={t('computers.link')} />}>
        <Text tone="warning">{t('computers.needsHttps', { address: server.url })}</Text>
      </Screen>
    );
  }
  return (
    <Screen header={<Header title={t('computers.link')} />}>
      <Text tone="muted">{t('computers.linkText')}</Text>
      <Segmented
        label={t('computers.system')}
        value={system}
        onChange={setSystem}
        options={[
          { value: 'windows', label: 'Windows' },
          { value: 'unix', label: t('computers.unix') },
        ]}
      />
      {!code || isOver ? (
        <>
          {isOver && <Text tone="warning">{t('computers.expired')}</Text>}
          <Button
            kind="primary"
            label={t(isOver ? 'computers.newCode' : 'computers.createCode')}
            busy={create.isPending}
            // The new one is recognised by comparing it with those already there.
            disabled={!computers}
            onPress={() => create.mutate({})}
          />
        </>
      ) : (
        <>
          <Text>{t(`computers.steps.${system}`)}</Text>
          <Code wrap text={linkingLines(system, server.url, code.code)} />
          <Text variant="caption" tone="muted">
            {t('computers.fromThere')}
          </Text>
          <View style={styles.waiting}>
            <ActivityIndicator
              size={16}
              color={colors.cyan}
              accessibilityLabel={t('activity.running')}
            />
            <Text variant="callout" tone="cyan" style={styles.grow}>
              {t('computers.waiting', { time: formatTime(code.expiresAt) })}
            </Text>
          </View>
        </>
      )}
      <Text variant="caption" tone="faint">
        {t(`computers.about.${system}`)}
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  waiting: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  grow: { flex: 1, minWidth: 0 },
});
