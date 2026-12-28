import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, ReduceMotion } from 'react-native-reanimated';
import { colors, space } from '@/theme';
import { Corners, type Place } from './corners';
import type { NucleusMood } from './nucleus';
import { FIXED_ROOM, Text, useLargeText } from './text';

/** What an instrument reads, on a corner of the nucleus. With large text it is a tile of its own. */
export function Reading({
  place,
  label,
  value,
  onPress,
  delay = 0,
}: {
  place: Place;
  label: string;
  value: string;
  onPress?: () => void;
  delay?: number;
}) {
  const large = useLargeText();
  const scale = large ? undefined : FIXED_ROOM;
  const box = [styles.box, !large && place.endsWith('Right') && styles.right];
  const content = (
    <>
      <Text variant="tag" tone="faint" maxFontSizeMultiplier={scale}>
        {label}
      </Text>
      <Text variant="heading" maxFontSizeMultiplier={scale}>
        {value}
      </Text>
      <Corners only={large ? undefined : [place]} />
    </>
  );
  return (
    <Animated.View
      entering={FadeIn.delay(delay).duration(400).reduceMotion(ReduceMotion.System)}
      style={large ? styles.tile : [styles.reading, styles[place]]}
    >
      {onPress ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${value}`}
          onPress={onPress}
          hitSlop={4}
          style={({ pressed }) => [box, pressed && styles.pressed]}
        >
          {content}
        </Pressable>
      ) : (
        <View style={box}>{content}</View>
      )}
    </Animated.View>
  );
}

/** Where the readings that are tiles stand, one beside the other. */
export function Tiles({ children }: { children: ReactNode }) {
  return <View style={styles.tiles}>{children}</View>;
}

const LIGHTS: Record<NucleusMood, string> = {
  idle: colors.success,
  listening: colors.cyan,
  thinking: colors.cyan,
  speaking: colors.cyan,
  asking: colors.warning,
  off: colors.danger,
};

/** What JARVIS is doing, in words, with a light of the colour of the nucleus. */
export function StateLine({
  mood,
  text,
  children,
}: {
  mood: NucleusMood;
  text: string;
  children?: ReactNode;
}) {
  const color = LIGHTS[mood];
  return (
    <View style={styles.state}>
      <View style={[styles.light, { backgroundColor: color, boxShadow: `0px 0px 8px ${color}` }]} />
      <Text variant="callout" aria-live="polite" style={styles.stateText}>
        {text}
      </Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  reading: { position: 'absolute' },
  topLeft: { top: 0, left: 0 },
  topRight: { top: 0, right: 0 },
  bottomLeft: { bottom: 0, left: 0 },
  bottomRight: { bottom: 0, right: 0 },
  box: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 10, paddingVertical: 5 },
  right: { alignItems: 'flex-end' },
  pressed: { backgroundColor: colors.accentSoft },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  tile: { flexGrow: 1, flexBasis: '46%', backgroundColor: colors.surface },
  state: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    minHeight: 24,
  },
  light: { width: 7, height: 7, borderRadius: 4 },
  stateText: { flexShrink: 1, fontWeight: '500' },
});
