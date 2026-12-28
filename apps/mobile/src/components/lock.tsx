import { API, STANDALONE_ACCOUNT } from '@jarvis/types';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { LockKeyhole, LockKeyholeOpen } from '@/components/icons';
import { useTranslation } from '@/i18n';
import { formatAgo } from '@/i18n/format';
import { useStandalone } from '@/services/capabilities';
import { useAction, useApi } from '@/services/query';
import { confirm, prompt, showToast } from '@/stores/feedback';
import { colors, radius, space } from '@/theme';
import { Button } from './button';
import { Card } from './surface';
import { Text } from './text';

/** The lock changes what JARVIS is doing, what it may do and what it proposes. */
const refreshes = [
  API.getDashboard,
  API.getSecurity,
  API.getGoal,
  API.listActivities,
  API.listApprovals,
  API.listAudit,
  API.listAutomations,
  API.listComputerTasks,
  API.listConversations,
  API.listGoals,
  API.listSuggestions,
];

/** Everything stops at once, without asking: who presses it may be in a hurry. */
export function LockButton({ small = false }: { small?: boolean }) {
  const { t } = useTranslation();
  const lock = useAction(API.lockJarvis, {
    refreshes,
    onSuccess: ({ stopped }) =>
      showToast(
        [t('lock.locked'), ...(stopped ? [t('activities.stopped', { count: stopped })] : [])].join(
          '. ',
        ),
      ),
  });
  return (
    <Button
      small={small}
      kind={small ? 'ghost' : 'danger'}
      icon={LockKeyhole}
      label={t('lock.lock')}
      busy={lock.isPending}
      onPress={() => lock.mutate({})}
    />
  );
}

/** Gives JARVIS its tools back. It takes who knows the password, not just the phone in their hands. */
export function UnlockButton({ small = false }: { small?: boolean }) {
  const { t } = useTranslation();
  const isStandalone = useStandalone();
  const unlock = useAction(API.unlockJarvis, {
    refreshes,
    onSuccess: () => showToast(t('lock.unlocked'), { tone: 'success' }),
  });
  const ask = async () => {
    const question = {
      title: t('lock.unlockTitle'),
      message: t('lock.unlockText'),
      action: t('lock.unlock'),
    };
    // Inside a page there is no password: it is enough to be there.
    const password = isStandalone
      ? (await confirm(question)) && STANDALONE_ACCOUNT.password
      : await prompt({ ...question, placeholder: t('auth.password'), secure: true });
    if (password) unlock.mutate({ body: { password } });
  };
  return (
    <Button
      small={small}
      kind={small ? 'secondary' : 'primary'}
      icon={LockKeyholeOpen}
      label={t('lock.unlock')}
      busy={unlock.isPending}
      onPress={() => void ask()}
    />
  );
}

/** The emergency brake, or the way back. */
export function LockCard({ lockedAt }: { lockedAt: string | null }) {
  const { t } = useTranslation();
  return (
    <Card>
      <Text variant="heading" role="heading">
        {t(lockedAt ? 'lock.locked' : 'lock.title')}
      </Text>
      <Text variant="callout" tone="muted">
        {lockedAt ? t('lock.since', { when: formatAgo(lockedAt) }) : t('lock.text')}
      </Text>
      {lockedAt ? <UnlockButton /> : <LockButton />}
    </Card>
  );
}

/** Where JARVIS is asked for something that it cannot do now. */
export function LockNotice({ style }: { style?: StyleProp<ViewStyle> }) {
  const { t } = useTranslation();
  const { data } = useApi(API.getDashboard);
  if (!data?.lockedAt) return null;
  return (
    <View style={[styles.notice, style]}>
      <LockKeyhole size={18} color={colors.danger} />
      <Text variant="caption" tone="muted" style={styles.words}>
        {t('lock.notice')}
      </Text>
      <UnlockButton small />
    </View>
  );
}

const styles = StyleSheet.create({
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.sm,
    paddingLeft: space.md,
    paddingRight: space.sm,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  words: { flex: 1 },
});
