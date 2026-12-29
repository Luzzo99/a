import { API, type SiriCommand, type SiriProblem } from '@jarvis/types';
import { useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { Redirect } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Button, IconButton } from '@/components/button';
import { mono } from '@/components/code';
import { Loaded } from '@/components/feedback';
import { Toggle } from '@/components/form';
import {
  AudioLines,
  CircleAlert,
  CircleCheck,
  Copy,
  Link2,
  Mic,
  RotateCw,
  Unplug,
  Volume2,
} from '@/components/icons';
import { Instructions } from '@/components/instructions';
import { Header, Screen } from '@/components/screen';
import { Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { formatAgo } from '@/i18n/format';
import { announce } from '@/services/announce';
import { useCapabilities } from '@/services/capabilities';
import { canBeLinkedTo } from '@/services/computers';
import { isApplePhone } from '@/services/device';
import { useManners } from '@/services/manners';
import { openApp } from '@/services/open-app';
import { useAction, useApi } from '@/services/query';
import { server } from '@/services/server';
import { useSettings } from '@/services/settings';
import { siriAddress } from '@/services/siri-address';
import { confirm, showToast } from '@/stores/feedback';
import { colors, space } from '@/theme';

/** What to do, in order. The numbers of the page, and those in its advice, come from here. */
const HERE = ['create', 'copy'] as const;
const THERE = [
  'describe',
  'findAsk',
  'ask',
  'prompt',
  'findSend',
  'send',
  'clear',
  'paste',
  'more',
  'method',
  'body',
  'file',
  'findSpeak',
  'speak',
  'name',
  'save',
] as const;
const TRIAL = ['run', 'say', 'allow', 'lock'] as const;
type Step = (typeof HERE | typeof THERE | typeof TRIAL)[number];
const STEPS: readonly Step[] = [...HERE, ...THERE, ...TRIAL];
const numberOf = (step: Step) => STEPS.indexOf(step) + 1;
/** From which step to which one. */
const TO_REDO: Record<SiriProblem, readonly [Step, Step]> = {
  action: ['findSend', 'speak'],
  address: ['paste', 'paste'],
  method: ['more', 'method'],
  words: ['body', 'file'],
};
const FACTS = [
  'first',
  'keyboard',
  'voice',
  'later',
  'confirm',
  'reach',
  'ends',
  'learns',
  'unlocked',
  'share',
  'covered',
] as const;
const TROUBLES = ['missing', 'url', 'privacy', 'reach', 'echo', 'name', 'locked', 'file'] as const;

/** Whether, after the trial, somebody has asked something for real. */
const isInUse = ({ provedAt, lastUsedAt }: SiriCommand) =>
  provedAt !== null && lastUsedAt !== provedAt;

/** Shortcuts: on a new one that is still empty, where the person has left it, or on one of theirs. */
const NEW_SHORTCUT = 'shortcuts://create-shortcut';
const AS_IT_WAS = 'shortcuts://';
const openShortcut = (name: string) => `shortcuts://open-shortcut?name=${encodeURIComponent(name)}`;

const refreshes = [API.getSiri, API.getSecurity, API.listAudit];

/**
 * How to ask JARVIS something through Siri without opening it. The shortcut is made by hand, once: here
 * are its steps, and what the server has seen of it so far.
 */
export default function SiriAsk() {
  const { t } = useTranslation();
  const isOffered = useCapabilities()?.siri;
  const siri = useApi(API.getSiri, undefined, { enabled: isOffered === true });
  const command = siri.data?.command;
  if (isOffered === false) return <Redirect href="/more" />;
  return (
    <Screen
      reading
      header={<Header title={t('siri.ask.title')} />}
      footer={command && !isInUse(command) && <Progress command={command} />}
    >
      <Text variant="heading">{t('siri.ask.heading')}</Text>
      <Text tone="muted">{t('siri.ask.text')}</Text>
      <Loaded query={siri}>
        {({ command: known }) => (
          <>
            {known?.provedAt ? <Ready command={known} /> : <Guide command={known} />}
            <Help />
            <Section title={t('siri.facts')} plain>
              {FACTS.map((fact) => (
                <Text key={fact} variant="callout" tone="muted">
                  {t(`siri.ask.facts.${fact}`)}
                </Text>
              ))}
            </Section>
          </>
        )}
      </Loaded>
    </Screen>
  );
}

/** The steps, with the buttons of those that are done here. */
function Guide({ command }: { command: SiriCommand | null }) {
  const { t } = useTranslation();
  const isHere = isApplePhone();
  const { autonomyMode } = useSettings();
  if (isHere && !canBeLinkedTo(server.url)) {
    return (
      <>
        <Text tone="warning">{t('siri.ask.needsHttps')}</Text>
        {command && <Command value={command} />}
      </>
    );
  }
  return (
    <>
      {command?.tellsAll ? (
        <Powers command={command} />
      ) : (
        <>
          <Text>{t('siri.ask.before')}</Text>
          <Text>{t(`siri.ask.does.${autonomyMode}`)}</Text>
        </>
      )}
      <Text variant="callout" tone="muted">
        {t(isHere ? 'siri.ask.beside' : 'siri.ask.elsewhere')}
      </Text>
      {command?.isRenewed ? (
        <Renewal command={command} isHere={isHere} />
      ) : (
        <Steps command={command} isHere={isHere} />
      )}
      {command && <Command value={command} />}
    </>
  );
}

function List({
  steps,
  from = numberOf(steps[0]!),
  more,
}: {
  steps: readonly Step[];
  /** The number of the first one, where nothing speaks of the others. */
  from?: number;
  more?: Partial<Record<Step, ReactNode>>;
}) {
  const { t } = useTranslation();
  const manners = useManners();
  return (
    <Instructions
      from={from}
      steps={steps.map((step) => ({
        text: t(`siri.ask.steps.${step}`, manners),
        more: more?.[step],
      }))}
    />
  );
}

function Steps({ command, isHere }: { command: SiriCommand | null; isHere: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <Section title={t('siri.ask.here')} plain>
        <List
          steps={HERE}
          more={{
            create: isHere && !command && <Create />,
            copy: command && isHere && <Address command={command} />,
          }}
        />
      </Section>
      <Section title={t('siri.ask.there')} plain>
        <List steps={THERE} />
      </Section>
      <Whole />
      <Section title={t('siri.ask.trial')} plain>
        <List steps={TRIAL} />
      </Section>
    </>
  );
}

/** What the finished shortcut looks like. */
function Whole() {
  const { t } = useTranslation();
  const manners = useManners();
  return (
    <Section title={t('siri.ask.whole')}>
      <Row icon={Mic} title={t('siri.ask.wholeAsk', manners)} />
      <Divider />
      <Row
        icon={Link2}
        title={t('siri.ask.wholeSend')}
        subtitle={t('siri.ask.wholeSendText')}
        lines={3}
      />
      <Divider />
      <Row icon={Volume2} title={t('siri.ask.wholeSpeak')} />
    </Section>
  );
}

/** The shortcut is there already: only the address in it has to change. */
function Renewal({ command, isHere }: { command: SiriCommand; isHere: boolean }) {
  const { t } = useTranslation();
  const [isGone, setGone] = useState(false);
  if (isGone) return <Steps command={command} isHere={isHere} />;
  return (
    <>
      <Section title={t('siri.ask.change')} plain>
        <Instructions
          steps={[
            {
              text: t('siri.ask.renewSteps.open'),
              more: isHere && <Address command={command} isThere />,
            },
            { text: t('siri.ask.renewSteps.replace') },
            { text: t('siri.ask.renewSteps.run') },
          ]}
        />
      </Section>
      {command.problem ? (
        // The advice sends back to these.
        <>
          <Section title={t('siri.ask.there')} plain>
            <List steps={THERE} />
          </Section>
          <Whole />
        </>
      ) : (
        <Button label={t('siri.ask.redo')} onPress={() => setGone(true)} />
      )}
    </>
  );
}

/** Gives an address. The one of before stops working. */
function Create({ isAnother = false }: { isAnother?: boolean }) {
  const { t } = useTranslation();
  const create = useAction(API.createSiri, { refreshes, onSuccess: siriAddress.keep });
  return (
    <Button
      kind="primary"
      label={t(isAnother ? 'siri.ask.renew' : 'siri.ask.create')}
      busy={create.isPending}
      onPress={() => create.mutate({})}
    />
  );
}

function Address({
  command,
  isThere = command.problem !== null,
}: {
  command: SiriCommand;
  /** The shortcut has its name already, and has even asked something. */
  isThere?: boolean;
}) {
  const { t } = useTranslation();
  const { data: kept, refetch } = useQuery({
    queryKey: ['siri-address', command.createdAt],
    queryFn: () => siriAddress.read(command.createdAt),
  });
  if (kept === undefined) return null;
  if (kept === null) {
    return (
      <>
        <Text tone="warning">{t('siri.ask.lost')}</Text>
        <Create isAnother />
      </>
    );
  }
  const copy = async () => {
    await Clipboard.setStringAsync(kept.address);
    showToast(t('common.copied'));
  };
  const open = async (place: string) => {
    await copy();
    if (place === NEW_SHORTCUT) await siriAddress.begin();
    // Only the app can tell: a browser never says whether something has opened.
    if (!(await openApp(place))) {
      showToast(`${t('siri.ask.help.missing')}. ${t('siri.ask.help.missingText')}`);
    }
    await refetch();
  };
  const isBegun = isThere || kept.isBegun;
  return (
    <>
      <View style={styles.address}>
        {/* Enough to recognize it in the other app. Taken by hand, it would bring its style along. */}
        <Text variant="callout" tone="muted" numberOfLines={1} style={styles.start}>
          {`${server.url}/…`}
        </Text>
        <IconButton icon={Copy} label={t('common.copy')} onPress={() => void copy()} />
      </View>
      {isThere ? (
        <Button
          kind="primary"
          label={t('siri.ask.copyAgain')}
          onPress={() => void open(openShortcut(t('siri.ask.title')))}
        />
      ) : (
        <Button
          kind="primary"
          label={t(isBegun ? 'siri.ask.goOn' : 'siri.ask.copy')}
          onPress={() => void open(isBegun ? AS_IT_WAS : NEW_SHORTCUT)}
        />
      )}
      {isBegun && !isThere && (
        <Button kind="ghost" label={t('siri.ask.empty')} onPress={() => void open(NEW_SHORTCUT)} />
      )}
    </>
  );
}

/** Always in sight: what the server knows of the trial, which happens in the other app. */
function Progress({ command: { provedAt, problem } }: { command: SiriCommand }) {
  const { t } = useTranslation();
  const [first, last] = problem ? TO_REDO[problem] : [];
  const text = provedAt
    ? t('siri.ask.works')
    : problem
      ? t(`siri.ask.problems.${problem}`, { step: numberOf(first!), last: numberOf(last!) })
      : t('siri.ask.waiting');
  useEffect(() => announce(text), [text]);
  return (
    <View style={styles.progress}>
      {provedAt ? (
        <CircleCheck size={20} color={colors.success} />
      ) : problem ? (
        <CircleAlert size={20} color={colors.warning} />
      ) : (
        <ActivityIndicator
          size={16}
          color={colors.cyan}
          accessibilityLabel={t('activity.running')}
        />
      )}
      <Text
        variant="callout"
        tone={provedAt ? 'success' : problem ? 'warning' : 'cyan'}
        style={styles.grow}
      >
        {text}
      </Text>
    </View>
  );
}

/** It has worked. */
function Ready({ command }: { command: SiriCommand }) {
  const { t } = useTranslation();
  const [isOpen, setOpen] = useState(false);
  useEffect(() => void siriAddress.forget(), []);
  return (
    <>
      {!isInUse(command) && <Text>{t('siri.ask.steps.lock')}</Text>}
      <Powers command={command} />
      <Command value={command} />
      {isOpen ? (
        <>
          <Section title={t('siri.ask.there')} plain>
            <List steps={THERE} from={1} />
          </Section>
          <Whole />
        </>
      ) : (
        <Button label={t('siri.ask.again')} onPress={() => setOpen(true)} />
      )}
    </>
  );
}

/** What it may tell, and the permission without which the first question about the weather stops. */
function Powers({ command: { tellsAll } }: { command: SiriCommand }) {
  const { t } = useTranslation();
  const { autonomyMode } = useSettings();
  // In manual mode each search is confirmed all the same.
  const searches = useCapabilities()?.webSearch === true && autonomyMode !== 'manual';
  const permissions = useApi(API.listPermissions, undefined, { enabled: searches });
  const allow = useAction(API.setPermission, { refreshes: [API.listPermissions] });
  const choose = useAction(API.updateSiri, { refreshes });
  const web = permissions.data?.items.find(({ scope }) => scope === 'web:read');
  const all = choose.isPending ? choose.variables.body.tellsAll : tellsAll;
  const does = t(`siri.ask.does.${autonomyMode}`);
  return (
    <Section title={t('siri.ask.powers')} text={all ? does : `${t('siri.ask.tellsDay')} ${does}`}>
      <Toggle
        title={t('siri.ask.tellsAll')}
        text={t('siri.ask.tellsAllText')}
        value={all}
        onChange={(value) => choose.mutate({ body: { tellsAll: value } })}
      />
      {searches && web && (!web.granted || allow.isSuccess) && (
        <>
          <Divider />
          <Toggle
            title={web.title}
            text={t('siri.ask.webText')}
            value={allow.isPending ? allow.variables.body.granted : web.granted}
            onChange={(granted) =>
              allow.mutate({ params: { scope: web.scope }, body: { granted } })
            }
          />
        </>
      )}
    </Section>
  );
}

/** The shortcut as the server knows it: only its key, and when it was used. */
function Command({ value }: { value: SiriCommand }) {
  const { t } = useTranslation();
  const canRenew = isApplePhone() && canBeLinkedTo(server.url);
  const remove = useAction(API.removeSiri, {
    refreshes,
    onSuccess: () => {
      void siriAddress.forget();
      showToast(t('siri.ask.removed'), { tone: 'success' });
    },
  });
  const renew = useAction(API.createSiri, { refreshes, onSuccess: siriAddress.keep });
  const askRemove = async () => {
    const agreed = await confirm({
      title: t('security.close'),
      message: t('siri.ask.removeText'),
      action: t('security.close'),
      destructive: true,
    });
    if (agreed) remove.mutate({});
  };
  const askRenew = async () => {
    const agreed = await confirm({
      title: t('siri.ask.renew'),
      message: t('siri.ask.renewText'),
      action: t('siri.ask.renew'),
    });
    if (agreed) renew.mutate({});
  };
  return (
    <Section title={t('siri.ask.command')}>
      <Row
        icon={AudioLines}
        title={t(value.provedAt ? 'siri.ask.linked' : 'siri.ask.made')}
        subtitle={
          value.lastUsedAt
            ? t('security.lastSeen', { when: formatAgo(value.lastUsedAt) })
            : t('siri.ask.never')
        }
      />
      {canRenew && (
        <>
          <Divider />
          <Row
            icon={RotateCw}
            title={t('siri.ask.renew')}
            trailing={null}
            onPress={() => void askRenew()}
          />
        </>
      )}
      <Divider />
      <Row
        icon={Unplug}
        title={t('security.close')}
        tone="danger"
        trailing={null}
        onPress={() => void askRemove()}
      />
    </Section>
  );
}

/** What the iPhone says when something is missing, in its words, and what to do. */
function Help() {
  const { t } = useTranslation();
  return (
    <Section title={t('siri.ask.wrong')}>
      {TROUBLES.map((trouble, index) => (
        <View key={trouble}>
          {index > 0 && <Divider />}
          <Row
            title={t(`siri.ask.help.${trouble}`)}
            subtitle={t(`siri.ask.help.${trouble}Text`)}
            lines={7}
          />
        </View>
      ))}
    </Section>
  );
}

const styles = StyleSheet.create({
  address: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  start: { flex: 1, minWidth: 0, fontFamily: mono, userSelect: 'none' },
  progress: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  grow: { flex: 1, minWidth: 0 },
});
