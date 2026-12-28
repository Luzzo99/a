import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { voiceLevel } from '@/services/voice/level';
import { tap } from '../button';
import { Nucleus, type NucleusMood } from '../nucleus';

/** Smaller than this it would be a dot. */
const SMALLEST = 0.26;
const MOVE = { duration: 320 };

/** The nucleus, as large as what is written leaves room for. */
export function Stage({
  mood,
  label,
  onPress,
}: {
  mood: NucleusMood;
  label: string;
  onPress: () => void;
}) {
  const size = Math.min(useWindowDimensions().width * 0.95, 460);
  const [room, setRoom] = useState<number | null>(null);
  const placed = useRef(false);
  const middle = useSharedValue(0);
  const scale = useSharedValue(1);
  useEffect(() => {
    if (room === null) return;
    const wanted = Math.min(1, Math.max(SMALLEST, room / size));
    middle.set(placed.current ? withTiming(room / 2, MOVE) : room / 2);
    scale.set(placed.current ? withTiming(wanted, MOVE) : wanted);
    placed.current = true;
  }, [room, size, middle, scale]);
  // It keeps its size and is only shown smaller: to draw it again at each step would be slow.
  const place = useAnimatedStyle(() => ({
    transform: [{ translateY: middle.get() - size / 2 }, { scale: scale.get() }],
  }));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => {
        tap();
        onPress();
      }}
      onLayout={({ nativeEvent }) => setRoom(nativeEvent.layout.height)}
      style={styles.stage}
    >
      {room !== null && (
        <Animated.View style={[styles.nucleus, { width: size, height: size }, place]}>
          <Nucleus size={size} mood={mood} level={voiceLevel} opens />
        </Animated.View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, minHeight: 96, alignItems: 'center' },
  nucleus: { position: 'absolute', top: 0, pointerEvents: 'none' },
});
