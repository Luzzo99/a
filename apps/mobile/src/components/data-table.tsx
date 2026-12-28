import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { colors, space } from '@/theme';
import { Text, useTextScale } from './text';

export interface Cell {
  text: string;
  /** What to show, when it is more than the text alone. */
  content?: ReactNode;
}

const LETTER = 8.4;
const MIN_WIDTH = 56;
const MAX_WIDTH = 220;

/**
 * Rows and columns, with the titles in the first row. Each column is as wide as what it contains, and
 * the table scrolls when all of them together do not fit.
 */
export function DataTable({
  rows,
  align = [],
}: {
  rows: Cell[][];
  align?: readonly ('left' | 'center' | 'right' | null)[];
}) {
  const scale = useTextScale();
  const widths = (rows[0] ?? []).map((_, column) => {
    const longest = Math.max(...rows.map((cells) => cells[column]?.text.length ?? 0));
    return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, longest * LETTER + space.md)) * scale;
  });
  return (
    <ScrollView horizontal style={styles.table} contentContainerStyle={styles.wide}>
      <View style={styles.wide}>
        {rows.map((cells, row) => (
          <View key={row} style={[styles.row, row === 0 && styles.head]}>
            {cells.map(({ text, content }, column) => (
              <Text
                key={column}
                variant="callout"
                selectable
                align={align[column] ?? 'left'}
                style={[styles.cell, row === 0 && styles.title, { flexBasis: widths[column] }]}
              >
                {content ?? text}
              </Text>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  table: { flexGrow: 0 },
  wide: { flexGrow: 1 },
  row: {
    flexDirection: 'row',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  head: { borderBottomColor: colors.lineStrong },
  title: { fontWeight: '700' },
  cell: { flexGrow: 1, flexShrink: 0, paddingVertical: space.sm, paddingRight: space.md },
});
