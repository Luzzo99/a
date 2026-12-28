import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { radius } from '@/theme';

/** The white edge that cameras need, in squares of the code. */
const EDGE = 4;

/** What the camera of a phone reads: dark on white, whatever the colours of the app. */
export function QrCode({
  rows,
  label,
  size = 216,
}: {
  /** A line of the code each, with 1 for the dark squares. */
  rows: string[];
  label: string;
  size?: number;
}) {
  const side = rows.length + 2 * EDGE;
  const path = rows
    .flatMap((row, y) =>
      [...row.matchAll(/1+/g)].map(
        ({ 0: { length }, index }) => `M${index + EDGE} ${y + EDGE}h${length}v1h-${length}z`,
      ),
    )
    .join('');
  return (
    <View accessible role="img" aria-label={label} style={styles.paper}>
      <Svg width={size} height={size} viewBox={`0 0 ${side} ${side}`}>
        <Path d={path} fill="#000000" />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  paper: {
    alignSelf: 'center',
    overflow: 'hidden',
    borderRadius: radius.sm,
    backgroundColor: '#FFFFFF',
  },
});
