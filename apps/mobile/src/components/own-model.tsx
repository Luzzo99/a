import { NATURAL_VOICE_LICENCE, PRIVATE_LISTENING_LICENCE } from '@jarvis/shared';
import { API, type OwnModelName } from '@jarvis/types';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from '@/i18n';
import { useCapabilities } from '@/services/capabilities';
import { openLink } from '@/services/links';
import { useApi } from '@/services/query';
import { fetchOwnModel, removeOwnModel } from '@/services/voice/own-models';
import { confirm } from '@/stores/feedback';
import { space } from '@/theme';
import { Button } from './button';
import { Download, FileText, Trash2 } from './icons';
import { Card, Divider, ProgressBar, Row, Section } from './surface';
import { Text } from './text';

const megabytes = (bytes: number) => Math.round(bytes / 1e6);

const LICENCES: Record<OwnModelName, string> = {
  voice: NATURAL_VOICE_LICENCE,
  ears: PRIVATE_LISTENING_LICENCE,
};

/** What JARVIS can have in himself, to speak or to hear: how to get it, and how to send it away. */
export function OwnModel({ model }: { model: OwnModelName }) {
  const { t } = useTranslation();
  const { standalone, voiceRealtime } = useCapabilities() ?? {};
  const [busy, setBusy] = useState(false);
  const { data } = useApi(
    API.getOwnModel,
    { params: { model } },
    { refetchInterval: (now) => (now?.state === 'arriving' ? 1_000 : false) },
  );
  if (!data) return null;
  const texts = model === 'voice' ? 'voiceSettings.natural' : 'voiceSettings.private';
  const { state, received, problem } = data;
  const size = megabytes(data.size);
  // The calls are another thing: who gives them a voice hears it too.
  const text =
    model === 'ears' && voiceRealtime
      ? `${t(`${texts}.text`)} ${t('voiceSettings.private.calls')}`
      : t(`${texts}.text`);
  const doing = async (work: (model: OwnModelName) => Promise<void>) => {
    setBusy(true);
    await work(model);
    setBusy(false);
  };
  const remove = async () => {
    const agreed = await confirm({
      title: t(`${texts}.remove`),
      message: t(`${texts}.removeText`, { size }),
      action: t('common.delete'),
      destructive: true,
    });
    if (agreed) await removeOwnModel(model);
  };
  const trouble = problem && (
    <Text variant="callout" tone="warning">
      {problem}
    </Text>
  );

  if (state === 'ready') {
    return (
      <Section {...(model === 'ears' && { title: t(`${texts}.title`), text })}>
        {trouble && <View style={styles.trouble}>{trouble}</View>}
        <Row
          icon={FileText}
          title={t(`${texts}.licence`)}
          subtitle={t(`${texts}.licenceText`)}
          lines={3}
          onPress={() => void openLink(LICENCES[model])}
        />
        <Divider />
        <Row
          icon={Trash2}
          tone="danger"
          title={t(`${texts}.remove`)}
          onPress={() => void remove()}
        />
      </Section>
    );
  }
  // When everything is here it takes some more time to get ready.
  const progress =
    received < data.size
      ? t(`${texts}.arriving`, { received: megabytes(received), size })
      : t(`${texts}.preparing`);
  return (
    <Section title={t(`${texts}.title`)} plain>
      <Card>
        {state === 'arriving' ? (
          <>
            <Text variant="callout">{progress}</Text>
            <ProgressBar value={received / data.size} label={progress} />
            {standalone && (
              <Text variant="caption" tone="muted">
                {t('voiceSettings.natural.keepOpen')}
              </Text>
            )}
            <Button
              kind="secondary"
              label={t('common.cancel')}
              busy={busy}
              onPress={() => void doing(removeOwnModel)}
            />
          </>
        ) : (
          <>
            <Text variant="callout">{text}</Text>
            {trouble}
            <Button
              icon={Download}
              label={problem ? t('common.retry') : t('voiceSettings.get', { size })}
              busy={busy}
              onPress={() => void doing(fetchOwnModel)}
            />
            <Text variant="caption" tone="muted">
              {t(`${texts}.needs`)}
            </Text>
          </>
        )}
      </Card>
    </Section>
  );
}

const styles = StyleSheet.create({ trouble: { padding: space.lg } });
