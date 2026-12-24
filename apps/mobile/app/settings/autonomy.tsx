import { CircleCheck, Circle } from '@/components/icons';
import { StyleSheet, View } from 'react-native';
import { Choice } from '@/components/button';
import { Header, Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { saveSettings, useSettings } from '@/services/settings';
import { colors, radius, space } from '@/theme';

export default function Autonomy() {
  const { t } = useTranslation();
  const { autonomyMode } = useSettings();
  return (
    <Screen header={<Header title={t('autonomy.title')} />}>
      <Text tone="muted">{t('autonomy.text')}</Text>
      <View style={styles.list} accessibilityRole="radiogroup">
        {(['manual', 'assisted', 'autonomous'] as const).map((mode) => {
          const checked = mode === autonomyMode;
          const Icon = checked ? CircleCheck : Circle;
          return (
            <Choice
              key={mode}
              accessibilityRole="radio"
              aria-checked={checked}
              onPress={() => void saveSettings({ autonomyMode: mode })}
              style={[styles.option, checked && styles.checked]}
            >
              <Icon size={24} color={checked ? colors.cyan : colors.faint} />
              <View style={styles.grow}>
                <Text variant="heading">{t(`autonomy.${mode}`)}</Text>
                <Text variant="callout" tone="muted">
                  {t(`autonomy.${mode}Text`)}
                </Text>
              </View>
            </Choice>
          );
        })}
      </View>
      <Text variant="callout" tone="faint">
        {t('autonomy.always')}
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1, gap: space.xs },
  list: { gap: space.md },
  option: {
    flexDirection: 'row',
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  checked: { borderColor: colors.cyan, backgroundColor: colors.accentSoft },
});
