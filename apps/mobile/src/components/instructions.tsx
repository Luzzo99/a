import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { space } from '@/theme';
import { Text } from './text';

/** What a person has to do by hand, one thing after the other. */
export function Instructions({ steps }: { steps: { text: string; more?: ReactNode }[] }) {
  return (
    <View style={styles.steps}>
      {steps.map(({ text, more }, index) => (
        <View key={text} style={styles.step}>
          <Text variant="figure" tone="cyan" style={styles.number} aria-hidden>
            {index + 1}
          </Text>
          <View style={styles.what}>
            <Text>{text}</Text>
            {more}
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  steps: { gap: space.lg },
  step: { flexDirection: 'row', gap: space.sm },
  number: { minWidth: 24 },
  what: { flex: 1, minWidth: 0, gap: space.sm },
});
