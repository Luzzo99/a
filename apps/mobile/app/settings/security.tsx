import {
  API,
  SESSION_DAYS,
  type SecurityOverview,
  type Session,
  type SessionDays,
} from '@jarvis/types';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { View } from 'react-native';
import { AuditRows } from '@/components/audit';
import { Button } from '@/components/button';
import { Devices, useManageDevice } from '@/components/devices';
import { Loaded } from '@/components/feedback';
import { Toggle } from '@/components/form';
import {
  AudioLines,
  Gauge,
  KeyRound,
  LifeBuoy,
  Hourglass,
  Monitor,
  Plug,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  type LucideIcon,
} from '@/components/icons';
import { LockCard } from '@/components/lock';
import { Header, Screen } from '@/components/screen';
import { Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useNow } from '@/hooks/use-now';
import { useTranslation } from '@/i18n';
import { formatAgo } from '@/i18n/format';
import { canConfirmIdentity, confirmIdentity } from '@/services/biometrics';
import { useStandalone } from '@/services/capabilities';
import { useApi } from '@/services/query';
import { saveSettings, useSettings } from '@/services/settings';
import { choose } from '@/stores/feedback';

const DAY = 24 * 60 * 60 * 1_000;
/** A device that has been still for longer is probably no longer in use. */
const UNUSED_DAYS = 30;
/** Fewer are easy to finish before noticing it. */
const FEW_CODES = 3;
/** Anybody mistypes a password now and then. */
const MANY_FAILURES = 5;
const LATEST = { query: { limit: 5 } };

/** Everything that decides who gets in and what JARVIS may do, in one place. */
export default function Security() {
  const { t } = useTranslation();
  const isStandalone = useStandalone();
  const security = useApi(API.getSecurity);
  const sessions = useApi(API.listSessions);
  return (
    <Screen header={<Header title={t('security.title')} />}>
      <Loaded query={security}>
        {(overview) => (
          <Loaded query={sessions}>
            {({ items }) => (
              <>
                {!isStandalone && <Advice overview={overview} sessions={items} />}
                <LockCard lockedAt={overview.lockedAt} />
                {!isStandalone && (
                  <>
                    <Access overview={overview} />
                    <Devices sessions={items} hasSiri={overview.siri !== null} />
                  </>
                )}
                <Powers overview={overview} isStandalone={isStandalone} />
                <Latest />
              </>
            )}
          </Loaded>
        )}
      </Loaded>
      {!isStandalone && (
        <Text variant="caption" tone="faint">
          {t('security.note')}
        </Text>
      )}
    </Screen>
  );
}

/** The phone can ask who is holding it. */
const useIdentity = () =>
  useQuery({ queryKey: ['identity'], queryFn: canConfirmIdentity, staleTime: 0 }).data;

/** Who turns this protection on or off must be the person it protects. */
async function setBiometricApprovals(biometricApprovals: boolean): Promise<void> {
  if (await confirmIdentity()) await saveSettings({ biometricApprovals });
}

interface Suggestion {
  icon: LucideIcon;
  title: string;
  text: string;
  isUrgent?: boolean;
  onPress: () => void;
}

/** What could be safer, the most urgent first. Each line leads to where it is put right. */
function Advice({ overview, sessions }: { overview: SecurityOverview; sessions: Session[] }) {
  const { t } = useTranslation();
  const router = useRouter();
  const now = useNow();
  const { biometricApprovals } = useSettings();
  const hasIdentity = useIdentity();
  const manage = useManageDevice();
  const { passwordKnown, secondFactor, failedSignIns } = overview;
  const unused = sessions.filter(
    ({ current, lastSeenAt }) =>
      !current && now.getTime() - Date.parse(lastSeenAt) > UNUSED_DAYS * DAY,
  );
  const advice: Suggestion[] = [
    ...(passwordKnown
      ? [
          {
            icon: ShieldAlert,
            title: t('security.known'),
            text: t('security.knownText', {
              device: passwordKnown.device,
              when: formatAgo(passwordKnown.at),
            }),
            isUrgent: true,
            onPress: () => router.push('/settings/password'),
          },
        ]
      : []),
    ...(failedSignIns >= MANY_FAILURES
      ? [
          {
            icon: ShieldAlert,
            title: t('security.failed', { count: failedSignIns }),
            text: t('security.failedText'),
            onPress: () => router.push({ pathname: '/settings/audit', params: { area: 'auth' } }),
          },
        ]
      : []),
    ...(!secondFactor.enabledAt
      ? [
          {
            icon: Smartphone,
            title: t('security.secondFactorOff'),
            text: t('security.secondFactorOffText'),
            onPress: () => router.push('/settings/second-factor'),
          },
        ]
      : secondFactor.recoveryCodes < FEW_CODES
        ? [
            {
              icon: LifeBuoy,
              title: t('security.fewCodes', { count: secondFactor.recoveryCodes }),
              text: t('security.fewCodesText'),
              onPress: () => router.push('/settings/second-factor'),
            },
          ]
        : []),
    ...(hasIdentity && !biometricApprovals
      ? [
          {
            icon: ShieldCheck,
            title: t('security.biometricOff'),
            text: t('security.biometricOffText'),
            onPress: () => void setBiometricApprovals(true),
          },
        ]
      : []),
    ...unused.map((session) => ({
      icon: Hourglass,
      title: t('security.unused', { name: session.deviceName }),
      text: t('security.unusedText', { when: formatAgo(session.lastSeenAt) }),
      onPress: () => void manage(session),
    })),
  ];
  if (advice.length === 0) {
    return (
      <Section>
        <Row icon={ShieldCheck} title={t('security.fine')} subtitle={t('security.fineText')} />
      </Section>
    );
  }
  return (
    <Section title={t('security.advice')}>
      {advice.map(({ icon, title, text, isUrgent = false, onPress }, index) => (
        <View key={title}>
          {index > 0 && <Divider />}
          <Row
            icon={icon}
            title={title}
            subtitle={text}
            lines={4}
            tone={isUrgent ? 'danger' : 'text'}
            onPress={onPress}
          />
        </View>
      ))}
    </Section>
  );
}

function Access({ overview: { secondFactor, siri } }: { overview: SecurityOverview }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { biometricApprovals, sessionDays } = useSettings();
  const hasIdentity = useIdentity();
  const askDuration = async () => {
    const chosen = await choose<SessionDays>({
      title: t('security.duration'),
      selected: sessionDays,
      choices: SESSION_DAYS.map((count) => ({
        value: count,
        label: t('security.days', { count }),
      })),
    });
    if (chosen) await saveSettings({ sessionDays: chosen });
  };
  return (
    <Section title={t('security.access')}>
      <Row
        icon={KeyRound}
        title={t('security.changePassword')}
        onPress={() => router.push('/settings/password')}
      />
      <Divider />
      <Row
        icon={Smartphone}
        title={t('secondFactor.title')}
        subtitle={t(secondFactor.enabledAt ? 'secondFactor.on' : 'secondFactor.off')}
        onPress={() => router.push('/settings/second-factor')}
      />
      <Divider />
      {siri && (
        <>
          <Row
            icon={AudioLines}
            title={t('security.siri')}
            subtitle={
              siri.lastUsedAt
                ? t('security.lastSeen', { when: formatAgo(siri.lastUsedAt) })
                : t('siri.ask.never')
            }
            onPress={() => router.push('/settings/siri-ask')}
          />
          <Divider />
        </>
      )}
      <Row
        icon={Hourglass}
        title={t('security.duration')}
        subtitle={t('security.durationText', { count: sessionDays })}
        lines={4}
        onPress={() => void askDuration()}
      />
      <Divider />
      <Toggle
        title={t('security.biometric')}
        text={t(hasIdentity === false ? 'security.biometricMissing' : 'security.biometricText')}
        value={biometricApprovals}
        disabled={!hasIdentity && !biometricApprovals}
        onChange={(value) => void setBiometricApprovals(value)}
      />
    </Section>
  );
}

function Powers({
  overview: { tools, services, computers },
  isStandalone,
}: {
  overview: SecurityOverview;
  isStandalone: boolean;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const { autonomyMode } = useSettings();
  return (
    <Section title={t('security.powers')}>
      <Row
        icon={Gauge}
        title={t('more.autonomy')}
        subtitle={t(`autonomy.${autonomyMode}`)}
        onPress={() => router.push('/settings/autonomy')}
      />
      <Divider />
      <Row
        icon={SlidersHorizontal}
        title={t('more.tools')}
        subtitle={t('security.exceptions', { count: tools.off + tools.always })}
        onPress={() => router.push('/settings/tools')}
      />
      {!isStandalone && (
        <>
          <Divider />
          <Row
            icon={Plug}
            title={t('more.integrations')}
            subtitle={services.join(', ') || t('common.none')}
            onPress={() => router.push('/settings/integrations')}
          />
          <Divider />
          <Row
            icon={Monitor}
            title={t('more.computers')}
            subtitle={t('security.linked', { count: computers })}
            onPress={() => router.push('/computers')}
          />
        </>
      )}
    </Section>
  );
}

/** The last things in the register, and the way to the others. */
function Latest() {
  const { t } = useTranslation();
  const router = useRouter();
  const entries = useApi(API.listAudit, LATEST);
  return (
    <>
      <Loaded query={entries}>
        {({ items }) =>
          items.length > 0 && (
            <Section title={t('security.history')}>
              <AuditRows entries={items} />
            </Section>
          )
        }
      </Loaded>
      <Button label={t('security.wholeHistory')} onPress={() => router.push('/settings/audit')} />
    </>
  );
}
