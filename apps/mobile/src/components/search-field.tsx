import { X, type LucideIcon } from '@/components/icons';
import { StyleSheet, TextInput, View } from 'react-native';
import { useTranslation } from '@/i18n';
import { colors, radius, space, typography } from '@/theme';
import { IconButton } from './button';

export function SearchField({
  icon: Icon,
  label,
  value,
  onChangeText,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  onChangeText: (text: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.box}>
      <Icon size={18} color={colors.faint} />
      <TextInput
        accessibilityLabel={label}
        placeholder={label}
        placeholderTextColor={colors.faint}
        keyboardAppearance="dark"
        maxFontSizeMultiplier={1.5}
        inputMode="search"
        value={value}
        onChangeText={onChangeText}
        style={styles.input}
      />
      {value ? (
        <IconButton
          icon={X}
          size={18}
          color={colors.muted}
          label={t('common.cancel')}
          onPress={() => onChangeText('')}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 48,
    paddingLeft: space.lg,
    paddingRight: space.xs,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  input: {
    // With smaller letters the browser of the iPhone enlarges the page.
    ...typography.body,
    lineHeight: undefined,
    flex: 1,
    minWidth: 0,
    minHeight: 46,
    color: colors.text,
    outlineWidth: 0,
  },
});
