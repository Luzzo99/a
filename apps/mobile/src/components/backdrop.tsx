import { useId } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Pattern, Rect, Stop } from 'react-native-svg';
import { colors } from '@/theme';

const CELL = 128;
const LINES = [0, 32, 64, 96].map((at) => `M0 ${at}.5H${CELL}M${at}.5 0V${CELL}`).join('');

/** The faint grid behind an instrument panel. It fades towards the bottom. */
export function Backdrop({ height }: { height: number }) {
  // A drawing cannot use what another one, hidden, has defined.
  const id = useId();
  return (
    <View aria-hidden style={[styles.backdrop, { height }]}>
      <Svg width="100%" height={height}>
        <Defs>
          <Pattern id={`grid${id}`} width={CELL} height={CELL} patternUnits="userSpaceOnUse">
            <Path d={LINES} stroke={colors.cyan} strokeOpacity={0.045} strokeWidth={1} />
            <Path d="M60 64.5h9M64.5 60v9" stroke={colors.cyan} strokeOpacity={0.3} />
          </Pattern>
          <LinearGradient id={`fade${id}`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0.35" stopColor={colors.background} stopOpacity={0} />
            <Stop offset="1" stopColor={colors.background} stopOpacity={1} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height={height} fill={`url(#grid${id})`} />
        <Rect width="100%" height={height} fill={`url(#fade${id})`} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0, pointerEvents: 'none' },
});
