import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { ShieldQuestion } from '@/components/icons';
import { useTranslation } from '@/i18n';
import { colors, radius, space } from '@/theme';
import { Button } from './button';
import { Text } from './text';

/** Takes the place of what needs the AI, until the person agrees to its use. */
export function ConsentNotice() {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <View style={styles.box}>
      <ShieldQuestion size={22} color={colors.cyan} />
      <Text variant="callout" style={styles.text}>
        {t('consent.needed')}
      </Text>
      <Button small label={t('consent.read')} onPress={() => router.push('/consent')} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.lineStrong,
  },
  text: { flex: 1, minWidth: 0 },
});
