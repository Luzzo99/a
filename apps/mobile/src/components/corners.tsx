import { StyleSheet, View } from 'react-native';
import { colors } from '@/theme';

const PLACES = ['topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as const;
export type Place = (typeof PLACES)[number];

/** The marks of an instrument on the corners of what holds them. */
export function Corners({
  only = PLACES,
  color = colors.cyan,
  size = 9,
}: {
  only?: readonly Place[];
  color?: string;
  size?: number;
}) {
  return only.map((place) => (
    <View
      key={place}
      aria-hidden
      style={[styles.corner, styles[place], { width: size, height: size, borderColor: color }]}
    />
  ));
}

const EDGE = 1.5;
const styles = StyleSheet.create({
  corner: { position: 'absolute', opacity: 0.75, pointerEvents: 'none' },
  topLeft: { top: 0, left: 0, borderTopWidth: EDGE, borderLeftWidth: EDGE },
  topRight: { top: 0, right: 0, borderTopWidth: EDGE, borderRightWidth: EDGE },
  bottomLeft: { bottom: 0, left: 0, borderBottomWidth: EDGE, borderLeftWidth: EDGE },
  bottomRight: { bottom: 0, right: 0, borderBottomWidth: EDGE, borderRightWidth: EDGE },
});
