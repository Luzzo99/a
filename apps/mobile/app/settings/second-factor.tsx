import { API, type SecondFactorSetup } from '@jarvis/types';
import { useState } from 'react';
import { Button } from '@/components/button';
import { Code } from '@/components/code';
import { Loaded } from '@/components/feedback';
import { Field } from '@/components/form';
import { LifeBuoy, ShieldCheck, ShieldOff, Smartphone } from '@/components/icons';
import { QrCode } from '@/components/qr-code';
import { Header, Screen } from '@/components/screen';
import { Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { formatDate } from '@/i18n/format';
import { describeError } from '@/services/errors';
import { openApp } from '@/services/open-app';
import { useAction, useApi } from '@/services/query';
import { hasMouse } from '@/services/voice/platform';
import { prompt, showToast } from '@/stores/feedback';

const DIGITS = 6;
const refreshes = [API.getSecurity, API.listAudit, API.listNotifications];

/** The codes of the phone asked after the password: how to have them, and how to do without. */
export default function SecondFactor() {
  const { t } = useTranslation();
  const security = useApi(API.getSecurity);
  const [setup, setSetup] = useState<SecondFactorSetup | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  return (
    <Screen form header={<Header title={t('secondFactor.title')} />}>
      {codes ? (
        <RecoveryCodes codes={codes} onKept={() => setCodes(null)} />
      ) : setup ? (
        <Setup
          setup={setup}
          onDone={(received) => {
            setSetup(null);
            setCodes(received);
          }}
        />
      ) : (
        <Loaded query={security}>
          {({ secondFactor: { enabledAt, recoveryCodes } }) =>
            enabledAt ? (
              <On since={enabledAt} left={recoveryCodes} onRenewed={setCodes} />
            ) : (
              <Off onBegun={setSetup} />
            )
          }
        </Loaded>
      )}
    </Screen>
  );
}

function Off({ onBegun }: { onBegun: (setup: SecondFactorSetup) => void }) {
  const { t } = useTranslation();
  const begin = useAction(API.beginSecondFactor, { onSuccess: onBegun });
  const ask = async () => {
    const password = await prompt({
      title: t('secondFactor.title'),
      message: t('secondFactor.password'),
      placeholder: t('auth.password'),
      action: t('secondFactor.turnOn'),
      secure: true,
    });
    if (password) begin.mutate({ body: { password } });
  };
  return (
    <>
      <Text>{t('secondFactor.text')}</Text>
      <Text tone="muted">{t('secondFactor.apps')}</Text>
      <Button
        kind="primary"
        icon={ShieldCheck}
        label={t('secondFactor.turnOn')}
        busy={begin.isPending}
        onPress={() => void ask()}
      />
    </>
  );
}

/** On a phone the app of the codes is a touch away. A computer shows the key to the phone. */
function Setup({
  setup,
  onDone,
}: {
  setup: SecondFactorSetup;
  onDone: (recoveryCodes: string[]) => void;
}) {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const confirm = useAction(API.confirmSecondFactor, {
    refreshes,
    silent: true,
    onSuccess: ({ recoveryCodes }) => onDone(recoveryCodes),
  });
  const digits = code.replace(/\D/g, '');
  const isComplete = digits.length === DIGITS;
  const submit = () => {
    if (isComplete && !confirm.isPending) confirm.mutate({ body: { code: digits } });
  };
  const open = async () => {
    if (!(await openApp(setup.link))) showToast(t('secondFactor.noApp'));
  };
  return (
    <>
      <Section title={t('secondFactor.add')} plain>
        {hasMouse ? (
          <>
            <Text tone="muted">{t('secondFactor.scan')}</Text>
            <QrCode rows={setup.qr} label={t('secondFactor.scan')} />
          </>
        ) : (
          <Button
            kind="primary"
            icon={Smartphone}
            label={t('secondFactor.openApp')}
            onPress={() => void open()}
          />
        )}
        <Text variant="callout" tone="muted">
          {t('secondFactor.byHand')}
        </Text>
        <Code text={setup.secret} wrap />
      </Section>
      <Section title={t('secondFactor.write')} plain>
        <Field
          label={t('auth.code')}
          hint={t('secondFactor.codeHint')}
          error={confirm.error ? describeError(confirm.error) : null}
          value={code}
          onChangeText={setCode}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={DIGITS + 1}
          onSubmitEditing={submit}
        />
        <Button
          kind="primary"
          label={t('secondFactor.turnOn')}
          disabled={!isComplete}
          busy={confirm.isPending}
          onPress={submit}
        />
      </Section>
    </>
  );
}

/** They are shown this once: the server keeps only their prints. */
function RecoveryCodes({ codes, onKept }: { codes: string[]; onKept: () => void }) {
  const { t } = useTranslation();
  return (
    <>
      <Section title={t('secondFactor.recovery')} plain>
        <Text>{t('secondFactor.recoveryText')}</Text>
        <Code text={codes.join('\n')} wrap />
        <Text tone="muted">{t('secondFactor.recoveryKeep')}</Text>
      </Section>
      <Button kind="primary" label={t('secondFactor.kept')} onPress={onKept} />
    </>
  );
}

function On({
  since,
  left,
  onRenewed,
}: {
  since: string;
  left: number;
  onRenewed: (codes: string[]) => void;
}) {
  const { t } = useTranslation();
  const renew = useAction(API.renewRecoveryCodes, {
    refreshes,
    onSuccess: ({ recoveryCodes }) => onRenewed(recoveryCodes),
  });
  const remove = useAction(API.removeSecondFactor, {
    refreshes,
    onSuccess: () => showToast(t('secondFactor.removed'), { tone: 'success' }),
  });
  /** Whoever has found the phone open knows neither of the two. */
  const askBoth = async (title: string, action: string) => {
    const password = await prompt({
      title,
      message: t('secondFactor.password'),
      placeholder: t('auth.password'),
      action: t('privacy.continue'),
      secure: true,
    });
    if (!password) return null;
    const code = await prompt({
      title,
      message: t('secondFactor.code'),
      placeholder: t('auth.code'),
      action,
      oneTimeCode: true,
    });
    return code && { password, code };
  };
  const askRenew = async () => {
    const body = await askBoth(t('secondFactor.renew'), t('secondFactor.renewAction'));
    if (body) renew.mutate({ body });
  };
  const askRemove = async () => {
    const body = await askBoth(t('secondFactor.remove'), t('secondFactor.removeAction'));
    if (body) remove.mutate({ body });
  };
  return (
    <Section>
      <Row
        icon={ShieldCheck}
        title={t('secondFactor.on')}
        subtitle={t('secondFactor.since', { when: formatDate(since) })}
      />
      <Divider />
      <Row
        icon={LifeBuoy}
        title={t('secondFactor.renew')}
        subtitle={`${t('secondFactor.left', { count: left })}. ${t('secondFactor.renewText')}`}
        lines={4}
        onPress={() => void askRenew()}
      />
      <Divider />
      <Row
        icon={ShieldOff}
        title={t('secondFactor.remove')}
        subtitle={t('secondFactor.removeText')}
        lines={4}
        tone="danger"
        trailing={null}
        onPress={() => void askRemove()}
      />
    </Section>
  );
}
