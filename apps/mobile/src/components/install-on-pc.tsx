import { StyleSheet, View } from 'react-native';
import { useTranslation } from '@/i18n';
import { INSTALL_LINE } from '@/services/computers';
import { space } from '@/theme';
import { Code } from './code';
import { Header, Screen } from './screen';
import { Section } from './surface';
import { Text } from './text';

/** A JARVIS that lives in a page reaches no computer: here is how to have one that does. */
export function InstallOnPc() {
  const { t } = useTranslation();
  return (
    <Screen header={<Header title={t('computers.title')} />}>
      <Text variant="heading">{t('computers.install.title')}</Text>
      <Text tone="muted">{t('computers.install.text')}</Text>
      <Section title={t('computers.install.how')} plain>
        <View style={styles.steps}>
          {(['open', 'paste', 'answer', 'phone'] as const).map((step, index) => (
            <View key={step} style={styles.step}>
              <Text variant="figure" tone="cyan" style={styles.number} aria-hidden>
                {index + 1}
              </Text>
              <View style={styles.what}>
                <Text>{t(`computers.install.${step}`)}</Text>
                {step === 'paste' && (
                  <>
                    <Code wrap text={INSTALL_LINE} />
                    <Text variant="caption" tone="muted">
                      {t('computers.install.copy')}
                    </Text>
                  </>
                )}
              </View>
            </View>
          ))}
        </View>
      </Section>
      <Text variant="caption" tone="faint">
        {t('computers.install.data')}
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  steps: { gap: space.lg },
  step: { flexDirection: 'row', gap: space.sm },
  number: { minWidth: 24 },
  what: { flex: 1, minWidth: 0, gap: space.sm },
});
