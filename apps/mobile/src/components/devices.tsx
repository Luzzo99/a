import { API, type Session } from '@jarvis/types';
import { View } from 'react-native';
import { Globe, LogOut, Smartphone } from '@/components/icons';
import { useTranslation } from '@/i18n';
import { formatAgo, formatMoment } from '@/i18n/format';
import { useAction } from '@/services/query';
import { choose, confirm, showToast } from '@/stores/feedback';
import { Button } from './button';
import { Divider, Row, Section } from './surface';

const refreshes = [API.listSessions];

/** Shows what is known of a device, and sends it away if the user wants. */
export function useManageDevice(): (session: Session) => Promise<void> {
  const { t } = useTranslation();
  const revoke = useAction(API.revokeSession, { refreshes });
  return async (session) => {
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
}

/** The devices signed in to the account. */
export function Devices({
  sessions,
  hasSiri,
}: {
  sessions: Session[];
  /** A shortcut of Siri goes away with the device that has made it. */
  hasSiri: boolean;
}) {
  const { t } = useTranslation();
  const manage = useManageDevice();
  const revokeOthers = useAction(API.revokeOtherSessions, {
    refreshes,
    onSuccess: ({ count }) => showToast(t('security.closed', { count }), { tone: 'success' }),
  });
  const askRevokeOthers = async () => {
    const agreed = await confirm({
      title: t('security.closeOthers'),
      message: [t('security.closeOthersText'), hasSiri && t('security.closesSiri')]
        .filter(Boolean)
        .join(' '),
      action: t('security.close'),
      destructive: true,
    });
    if (agreed) revokeOthers.mutate({});
  };
  return (
    <>
      <Section title={t('security.sessions')} text={t('security.sessionsText')}>
        {sessions.map((session, index) => (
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
        ))}
      </Section>
      {sessions.some((session) => !session.current) && (
        <Button
          kind="danger"
          icon={LogOut}
          label={t('security.closeOthers')}
          busy={revokeOthers.isPending}
          onPress={() => void askRevokeOthers()}
        />
      )}
    </>
  );
}
