import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/button';
import { Bot, Cloud, LockKeyhole, SlidersHorizontal } from '@/components/icons';
import { OperatorPages } from '@/components/operator';
import { Header, Screen, useBack } from '@/components/screen';
import { Card } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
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
  const [busy, setBusy] = useState(false);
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
        <View style={styles.actions}>
          <Button
            label={t('consent.later')}
            disabled={busy}
            onPress={goBack}
            style={styles.action}
          />
          <Button
            kind="primary"
            label={t('consent.agree')}
            busy={busy}
            onPress={() => void agree()}
            style={styles.action}
          />
        </View>
      }
    >
      <Text tone="muted">{t('consent.text')}</Text>
      {POINTS.map(([key, Icon]) => (
        <Card key={key} style={styles.point}>
          <Icon size={24} color={colors.cyan} strokeWidth={1.6} />
          <View style={styles.words}>
            <Text variant="heading">{t(`consent.${key}`)}</Text>
            <Text variant="callout" tone="muted">
              {t(`consent.${key}Text`)}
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
  action: { flex: 1 },
});
