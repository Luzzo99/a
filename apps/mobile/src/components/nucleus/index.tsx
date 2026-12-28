import { Canvas, Fill, Shader, Skia } from '@shopify/react-native-skia';
import { useIsFocused } from 'expo-router';
import { useEffect } from 'react';
import { PixelRatio, View } from 'react-native';
import {
  Easing,
  useDerivedValue,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { SKIA_SHADER } from './shader';
import { ENERGY, OPACITY, OPENING_MS, START, WARMTH, type NucleusProps } from './types';

const effect = Skia.RuntimeEffect.Make(SKIA_SHADER);

/** Drawn at two pixels per point at most: sharper is not visible and costs battery. */
const SCALE = Math.min(1, 2 / PixelRatio.get());

export function Nucleus({ size, mood = 'idle', level, opens = false }: NucleusProps) {
  // Its time stops for who asked for less motion, and on the pages that nobody sees: drawing it costs
  // battery.
  const moves = !useReducedMotion();
  const seen = useIsFocused();
  const time = useSharedValue(START);
  const frames = useFrameCallback(({ timeSincePreviousFrame }) => {
    time.set(time.get() + (timeSincePreviousFrame ?? 0) / 1000);
  }, false);
  useEffect(() => frames.setActive(moves && seen), [frames, moves, seen]);
  const energy = useSharedValue(ENERGY[mood]);
  const warmth = useSharedValue(WARMTH(mood));
  const opacity = useSharedValue(OPACITY(mood));
  useEffect(() => {
    energy.set(withTiming(ENERGY[mood], { duration: 700 }));
    warmth.set(withTiming(WARMTH(mood), { duration: 700 }));
    opacity.set(withTiming(OPACITY(mood), { duration: 500 }));
  }, [mood, energy, warmth, opacity]);

  const opening = useSharedValue(opens && moves ? 0 : 1);
  useEffect(() => {
    if (seen) opening.set(withTiming(1, { duration: OPENING_MS, easing: Easing.out(Easing.quad) }));
  }, [seen, opening]);

  const drawn = Math.round(size * SCALE);
  const uniforms = useDerivedValue(() => ({
    u_size: [drawn, drawn],
    u_time: time.get(),
    u_level: level ? level.get() : 0,
    u_energy: energy.get(),
    u_warmth: warmth.get(),
    u_opacity: opacity.get(),
    u_opening: opening.get(),
  }));
  if (!effect) return <View style={{ width: size, height: size }} />;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Canvas style={{ width: drawn, height: drawn, transform: [{ scale: size / drawn }] }}>
        <Fill>
          <Shader source={effect} uniforms={uniforms} />
        </Fill>
      </Canvas>
    </View>
  );
}

export type { NucleusMood } from './types';
