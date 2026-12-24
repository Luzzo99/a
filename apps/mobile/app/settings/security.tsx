import { API, type Session } from '@jarvis/types';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Globe, KeyRound, LogOut, Smartphone } from '@/components/icons';
import { View } from 'react-native';
import { Button } from '@/components/button';
import { Loaded } from '@/components/feedback';
import { Toggle } from '@/components/form';
import { Header, Screen } from '@/components/screen';
import { Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { formatAgo, formatMoment } from '@/i18n/format';
import { canConfirmIdentity, confirmIdentity } from '@/services/biometrics';
import { useAction, useApi } from '@/services/query';
import { saveSettings, useSettings } from '@/services/settings';
import { choose, confirm, showToast } from '@/stores/feedback';

export default function Security() {
  const { t } = useTranslation();
  const router = useRouter();
  const settings = useSettings();
  const sessions = useApi(API.listSessions);
  const available = useQuery({ queryKey: ['identity'], queryFn: canConfirmIdentity, staleTime: 0 });
  const refreshes = [API.listSessions];
  const revoke = useAction(API.revokeSession, { refreshes });
  const revokeOthers = useAction(API.revokeOtherSessions, {
    refreshes,
    onSuccess: ({ count }) => showToast(t('security.closed', { count }), { tone: 'success' }),
  });
  const others = sessions.data?.items.filter((session) => !session.current) ?? [];
  const manage = async (session: Session) => {
    const chosen = await choose({
      title: session.deviceName,
      message: [
        t('security.opened', { when: formatMoment(session.createdAt) }),
        session.ip ?? '',
        session.appVersion ? `JARVIS ${session.appVersion}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      choices: [{ value: 'revoke', label: t('security.close'), destructive: true }],
    });
    if (chosen) revoke.mutate({ params: { id: session.id } });
  };
  const askRevokeOthers = async () => {
    const agreed = await confirm({
      title: t('security.closeOthers'),
      message: t('security.closeOthersText'),
      action: t('security.close'),
      destructive: true,
    });
    if (agreed) revokeOthers.mutate({});
  };
  return (
    <Screen header={<Header title={t('security.title')} />}>
      <Section>
        <Row
          icon={KeyRound}
          title={t('security.changePassword')}
          onPress={() => router.push('/settings/password')}
        />
        <Divider />
        <Toggle
          title={t('security.biometric')}
          text={t(
            available.data === false ? 'security.biometricMissing' : 'security.biometricText',
          )}
          value={settings.biometricApprovals}
          disabled={!available.data && !settings.biometricApprovals}
          onChange={(biometricApprovals) =>
            // Who turns the protection off must be the person it protects.
            void confirmIdentity().then((confirmed) => {
              if (confirmed) return saveSettings({ biometricApprovals });
            })
          }
        />
      </Section>
      <Section title={t('security.sessions')} text={t('security.sessionsText')}>
        <Loaded query={sessions}>
          {({ items }) =>
            items.map((session, index) => (
              <View key={session.id}>
                {index > 0 && <Divider />}
                <Row
                  icon={session.platform === 'web' ? Globe : Smartphone}
                  title={session.deviceName}
                  subtitle={
                    session.current
                      ? t('security.current')
                      : t('security.lastSeen', { when: formatAgo(session.lastSeenAt) })
                  }
                  {...(session.current ? {} : { onPress: () => void manage(session) })}
                />
              </View>
            ))
          }
        </Loaded>
      </Section>
      {others.length > 0 && (
        <Button
          kind="danger"
          icon={LogOut}
          label={t('security.closeOthers')}
          busy={revokeOthers.isPending}
          onPress={() => void askRevokeOthers()}
        />
      )}
      <Text variant="caption" tone="faint">
        {t('security.note')}
      </Text>
    </Screen>
  );
}
