import { Canvas, Fill, Shader, Skia, useClock } from '@shopify/react-native-skia';
import { useEffect } from 'react';
import { PixelRatio, View } from 'react-native';
import {
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { SKIA_SHADER } from './shader';
import { ENERGY, OPACITY, type NucleusProps } from './types';

const effect = Skia.RuntimeEffect.Make(SKIA_SHADER);

/** Drawn at two pixels per point at most: sharper is not visible and costs battery. */
const SCALE = Math.min(1, 2 / PixelRatio.get());

export function Nucleus({ size, mood = 'idle', level }: NucleusProps) {
  const clock = useClock();
  const still = useReducedMotion();
  const energy = useSharedValue(ENERGY[mood]);
  const opacity = useSharedValue(OPACITY(mood));
  useEffect(() => {
    energy.set(withTiming(ENERGY[mood], { duration: 700 }));
    opacity.set(withTiming(OPACITY(mood), { duration: 500 }));
  }, [mood, energy, opacity]);

  const drawn = Math.round(size * SCALE);
  const uniforms = useDerivedValue(() => ({
    u_size: [drawn, drawn],
    u_time: still ? 12 : clock.get() / 1000,
    u_level: level ? level.get() : 0,
    u_energy: energy.get(),
    u_opacity: opacity.get(),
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
