import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/button';
import { Bot, Cloud, LockKeyhole, SlidersHorizontal } from '@/components/icons';
import { OperatorPages } from '@/components/operator';
import { Header, Screen, useBack } from '@/components/screen';
import { Card } from '@/components/surface';
import { Text, useLargeText } from '@/components/text';
import { useTranslation } from '@/i18n';
import { useAiName, useCapabilities } from '@/services/capabilities';
import { setAiConsent } from '@/services/consent';
import { showError } from '@/stores/feedback';
import { colors, space } from '@/theme';

const POINTS = [
  ['ai', Bot],
  ['provider', Cloud],
  ['kept', LockKeyhole],
  ['choice', SlidersHorizontal],
] as const;

/** What happens to the words of a person, told before the first one leaves the server. */
export default function Consent() {
  const { t } = useTranslation();
  const goBack = useBack();
  const ai = useAiName();
  // The answers of Claude reach only the page that holds the server: other things are true there.
  const inPage = useCapabilities()?.ai === 'claude';
  const [busy, setBusy] = useState(false);
  const large = useLargeText();
  const action = large ? null : styles.action;
  const agree = async () => {
    setBusy(true);
    try {
      await setAiConsent(true);
      goBack();
    } catch (error) {
      setBusy(false);
      showError(error);
    }
  };
  return (
    <Screen
      header={<Header back="close" title={t('consent.title')} />}
      footer={
        <View style={[styles.actions, large && styles.actionsLarge]}>
          <Button label={t('consent.later')} disabled={busy} onPress={goBack} style={action} />
          <Button
            kind="primary"
            label={t('consent.agree')}
            busy={busy}
            onPress={() => void agree()}
            style={action}
          />
        </View>
      }
    >
      <Text tone="muted">{t('consent.text')}</Text>
      {POINTS.map(([key, Icon]) => (
        <Card key={key} style={styles.point}>
          <Icon size={24} color={colors.cyan} strokeWidth={1.6} />
          <View style={styles.words}>
            <Text variant="heading">{t(`consent.${key}`, { ai })}</Text>
            <Text variant="callout" tone="muted">
              {inPage && (key === 'provider' || key === 'kept')
                ? t(`standalone.${key}Text`)
                : t(`consent.${key}Text`)}
            </Text>
          </View>
        </Card>
      ))}
      <OperatorPages />
    </Screen>
  );
}

const styles = StyleSheet.create({
  point: { flexDirection: 'row', gap: space.lg },
  words: { flex: 1, minWidth: 0, gap: space.xs },
  actions: { flexDirection: 'row', gap: space.md },
  actionsLarge: { flexDirection: 'column-reverse' },
  action: { flex: 1 },
});
