import type { ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { space } from '@/theme';
import { Text } from './text';

export const Figures = ({ children }: { children: ReactNode }) => (
  <View style={styles.figures}>{children}</View>
);

/**
 * A number with its name, readable to the last digit: on phones the letters of a long one shrink,
 * in browsers it takes a line of its own.
 */
export function Figure({
  label,
  value,
  tone = 'text',
}: {
  label: string;
  value: string;
  tone?: 'text' | 'success';
}) {
  return (
    <View style={styles.figure}>
      <Text variant="caption" tone="muted">
        {label}
      </Text>
      <Text
        variant="figure"
        tone={tone}
        {...(Platform.OS === 'web' ? null : { numberOfLines: 1, adjustsFontSizeToFit: true })}
      >
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  figures: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.lg, rowGap: space.md },
  figure: { flexGrow: 1, flexBasis: '40%', ...Platform.select({ web: { minWidth: 'auto' } }) },
});
