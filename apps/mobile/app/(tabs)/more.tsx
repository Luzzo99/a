import { useRouter, type Href } from 'expo-router';
import {
  AudioLines,
  Bot,
  Brain,
  CalendarDays,
  ChartNoAxesColumn,
  ClipboardList,
  FileText,
  FolderKanban,
  Gauge,
  Globe,
  LayoutDashboard,
  LockKeyhole,
  LogOut,
  Mic,
  Monitor,
  NotebookPen,
  Bell,
  Plug,
  ShieldCheck,
  ShieldQuestion,
  SlidersHorizontal,
  UserRound,
  type LucideIcon,
} from '@/components/icons';
import { Platform, View } from 'react-native';
import { OperatorSection } from '@/components/operator';
import { Header, Screen } from '@/components/screen';
import { Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { isApplePhone } from '@/services/device';
import { talkAddress } from '@/services/host';
import { server } from '@/services/server';
import { signOut, useSession } from '@/services/session';
import { useCapabilities, useStandalone } from '@/services/capabilities';
import { confirm } from '@/stores/feedback';

const GROUPS = [
  {
    title: 'more.space',
    rows: [
      ['more.agenda', '/agenda', CalendarDays],
      ['more.notes', '/notes', NotebookPen],
      ['more.memory', '/memory', Brain],
      ['more.agents', '/agents', Bot],
      ['more.documents', '/documents', FileText],
      ['more.searches', '/searches', Globe],
      ['more.projects', '/projects', FolderKanban],
      ['more.computers', '/computers', Monitor],
      ['more.finance', '/finance', ChartNoAxesColumn],
      ['more.approvals', '/approvals', ShieldQuestion],
    ],
  },
  {
    title: 'more.settings',
    rows: [
      ['more.autonomy', '/settings/autonomy', Gauge],
      ['more.integrations', '/settings/integrations', Plug],
      ['more.tools', '/settings/tools', SlidersHorizontal],
      ['more.voice', '/settings/voice', Mic],
      ['more.siri', '/settings/siri', AudioLines],
      ['more.notifications', '/settings/notifications', Bell],
      ['more.dashboard', '/settings/dashboard', LayoutDashboard],
    ],
  },
  {
    title: 'more.account',
    rows: [
      ['more.profile', '/profile', UserRound],
      ['more.security', '/settings/security', ShieldCheck],
      ['more.audit', '/settings/audit', ClipboardList],
      ['more.privacy', '/settings/privacy', LockKeyhole],
    ],
  },
] as const satisfies {
  title: string;
  rows: (readonly [string, Href, LucideIcon])[];
}[];

/** What makes no sense when the server lives inside the page. */
const NOT_STANDALONE: readonly Href[] = ['/settings/integrations'];

export default function More() {
  const { t } = useTranslation();
  const router = useRouter();
  const user = useSession((state) => state.user);
  const capabilities = useCapabilities();
  const standalone = useStandalone();
  const isOffered = (href: Href) => {
    if (href === '/searches') return capabilities?.webSearch;
    if (href === '/settings/siri') {
      // Beside the iPhone, a computer can show the steps of the shortcut.
      const isReader = Platform.OS === 'web' && capabilities?.siri;
      return (isApplePhone() || isReader) && talkAddress() !== null;
    }
    return !(standalone && NOT_STANDALONE.includes(href));
  };
  const askSignOut = async () => {
    const agreed = await confirm({
      title: t('more.signOut'),
      message: t('more.signOutText'),
      action: t('more.signOut'),
    });
    if (agreed) await signOut();
  };
  return (
    <Screen
      tabs
      header={
        <Header
          back="none"
          title={t('more.title')}
          subtitle={standalone ? user?.displayName : user?.email}
        />
      }
    >
      {GROUPS.map((group) => (
        <Section key={group.title} title={t(group.title)}>
          {group.rows
            .filter(([, href]) => isOffered(href))
            .map(([label, href, icon], index) => (
              <View key={href}>
                {index > 0 && <Divider />}
                <Row icon={icon} title={t(label)} onPress={() => router.push(href)} />
              </View>
            ))}
        </Section>
      ))}
      <OperatorSection />
      {!standalone && (
        <Section>
          <Row
            icon={LogOut}
            title={t('more.signOut')}
            tone="danger"
            trailing={null}
            onPress={() => void askSignOut()}
          />
        </Section>
      )}
      <Text variant="caption" tone="faint" align="center">
        {standalone
          ? `${t('standalone.welcomeText')} ${t('standalone.limits')}`
          : [
              `JARVIS ${capabilities?.version ?? ''}`.trim(),
              server.url.replace(/^https?:\/\//, ''),
            ].join(' · ')}
      </Text>
    </Screen>
  );
}
