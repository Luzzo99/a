import { NATURAL_VOICE_LICENCE } from '@jarvis/shared';
import { API } from '@jarvis/types';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from '@/i18n';
import { useStandalone } from '@/services/capabilities';
import { openLink } from '@/services/links';
import { useApi } from '@/services/query';
import { fetchNaturalVoice, removeNaturalVoice } from '@/services/voice/natural';
import { confirm } from '@/stores/feedback';
import { space } from '@/theme';
import { Button } from './button';
import { Download, FileText, Trash2 } from './icons';
import { Card, Divider, ProgressBar, Row, Section } from './surface';
import { Text } from './text';

const megabytes = (bytes: number) => Math.round(bytes / 1e6);

/** The voices that JARVIS can have in himself: how to get them, and how to send them away. */
export function NaturalVoice() {
  const { t } = useTranslation();
  const standalone = useStandalone();
  const [busy, setBusy] = useState(false);
  const { data } = useApi(API.getNaturalVoice, undefined, {
    refetchInterval: (voice) => (voice?.state === 'arriving' ? 1_000 : false),
  });
  if (!data) return null;
  const { state, received, problem } = data;
  const size = megabytes(data.size);
  const doing = async (work: () => Promise<void>) => {
    setBusy(true);
    await work();
    setBusy(false);
  };
  const remove = async () => {
    const agreed = await confirm({
      title: t('voiceSettings.natural.remove'),
      message: t('voiceSettings.natural.removeText', { size }),
      action: t('common.delete'),
      destructive: true,
    });
    if (agreed) await removeNaturalVoice();
  };
  const trouble = problem && (
    <Text variant="callout" tone="warning">
      {problem}
    </Text>
  );

  if (state === 'ready') {
    return (
      <Section>
        {trouble && <View style={styles.trouble}>{trouble}</View>}
        <Row
          icon={FileText}
          title={t('voiceSettings.natural.licence')}
          subtitle={t('voiceSettings.natural.licenceText')}
          onPress={() => void openLink(NATURAL_VOICE_LICENCE)}
        />
        <Divider />
        <Row
          icon={Trash2}
          tone="danger"
          title={t('voiceSettings.natural.remove')}
          onPress={() => void remove()}
        />
      </Section>
    );
  }
  // When everything is here it takes some more time to get ready.
  const progress =
    received < data.size
      ? t('voiceSettings.natural.arriving', { received: megabytes(received), size })
      : t('voiceSettings.natural.preparing');
  return (
    <Section title={t('voiceSettings.natural.title')} plain>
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
              onPress={() => void doing(removeNaturalVoice)}
            />
          </>
        ) : (
          <>
            <Text variant="callout">{t('voiceSettings.natural.text')}</Text>
            {trouble}
            <Button
              icon={Download}
              label={problem ? t('common.retry') : t('voiceSettings.natural.get', { size })}
              busy={busy}
              onPress={() => void doing(fetchNaturalVoice)}
            />
            <Text variant="caption" tone="muted">
              {t('voiceSettings.natural.wifi')}
            </Text>
          </>
        )}
      </Card>
    </Section>
  );
}

const styles = StyleSheet.create({ trouble: { padding: space.lg } });
