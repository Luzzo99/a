import type { ImageAttachment } from '@jarvis/types';
import { ActivityIndicator, Modal, StyleSheet, View, useWindowDimensions } from 'react-native';
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler';
import Animated, {
  clamp,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import { ImageOff, X } from '@/components/icons';
import { useTranslation } from '@/i18n';
import { usePhoto } from '@/services/attachments';
import { colors, space } from '@/theme';
import { IconButton } from './button';
import { Text } from './text';

const LARGEST = 6;
/** Fingers never put a photo back to exactly its size. */
const NEARLY_WHOLE = 1.05;
/** What two taps on a point do. */
const CLOSER = 2.5;
/** How far a photo has to be dragged, to be put away. */
const AWAY = 110;

/** A photo as large as the screen, to be looked at closely with two fingers. */
export function PhotoViewer({ photo, onClose }: { photo: ImageAttachment; onClose: () => void }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { data, isError } = usePhoto(photo.id);
  return (
    <Modal
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
      navigationBarTranslucent
      aria-label={photo.name}
    >
      {/* On Android a window of its own needs its own. */}
      <GestureHandlerRootView style={styles.window}>
        {data ? (
          <Closer photo={photo} uri={data} onClose={onClose} />
        ) : (
          <View style={[styles.window, styles.center]}>
            {isError ? (
              <>
                <ImageOff size={32} color={colors.faint} />
                <Text tone="muted">{t('attachments.missing')}</Text>
              </>
            ) : (
              <ActivityIndicator color={colors.cyan} />
            )}
          </View>
        )}
        <IconButton
          icon={X}
          label={t('common.close')}
          filled
          onPress={onClose}
          style={[styles.close, { top: insets.top + space.md }]}
        />
      </GestureHandlerRootView>
    </Modal>
  );
}

function Closer({
  photo,
  uri,
  onClose,
}: {
  photo: ImageAttachment;
  uri: string;
  onClose: () => void;
}) {
  const window = useWindowDimensions();
  const fit = Math.min(window.width / photo.width, window.height / photo.height);
  const width = photo.width * fit;
  const height = photo.height * fit;
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);

  /** How far the photo can go, from the middle, without leaving a side of the screen empty. */
  const reach = (size: number, room: number, times: number) => {
    'worklet';
    return Math.max(0, (size * times - room) / 2);
  };
  /** Makes the photo larger or smaller around a point of the screen, which stays where it is. */
  const zoom = (times: number, pointX: number, pointY: number, animated: boolean) => {
    'worklet';
    const next = clamp(times, 1, LARGEST);
    const ratio = next / scale.get();
    const fromX = pointX - window.width / 2;
    const fromY = pointY - window.height / 2;
    const farX = reach(width, window.width, next);
    const farY = reach(height, window.height, next);
    const toX = clamp(fromX - (fromX - x.get()) * ratio, -farX, farX);
    const toY = clamp(fromY - (fromY - y.get()) * ratio, -farY, farY);
    scale.set(animated ? withTiming(next) : next);
    x.set(animated ? withTiming(toX) : toX);
    y.set(animated ? withTiming(toY) : toY);
  };

  const pinch = usePinchGesture({
    onUpdate: ({ scaleChange, focalX, focalY }) => {
      'worklet';
      zoom(scale.get() * scaleChange, focalX, focalY, false);
    },
    onDeactivate: () => {
      'worklet';
      if (scale.get() < NEARLY_WHOLE) zoom(1, 0, 0, true);
    },
  });
  const pan = usePanGesture({
    onUpdate: ({ changeX, changeY }) => {
      'worklet';
      if (scale.get() < NEARLY_WHOLE) {
        y.set(y.get() + changeY);
        return;
      }
      const farX = reach(width, window.width, scale.get());
      const farY = reach(height, window.height, scale.get());
      x.set(clamp(x.get() + changeX, -farX, farX));
      y.set(clamp(y.get() + changeY, -farY, farY));
    },
    onDeactivate: () => {
      'worklet';
      if (scale.get() >= NEARLY_WHOLE) return;
      if (Math.abs(y.get()) > AWAY) scheduleOnRN(onClose);
      else y.set(withTiming(0));
    },
  });
  const twice = useTapGesture({
    numberOfTaps: 2,
    // Without these, a finger that moves the photo and another touch would count as two taps.
    maxDistance: 16,
    maxDelay: 280,
    onActivate: ({ x: pointX, y: pointY }) => {
      'worklet';
      zoom(scale.get() > 1 ? 1 : CLOSER, pointX, pointY, true);
    },
  });
  const gesture = useSimultaneousGestures(pinch, pan, twice);

  const place = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() }, { translateY: y.get() }, { scale: scale.get() }],
  }));
  const behind = useAnimatedStyle(() => ({
    opacity:
      scale.get() < NEARLY_WHOLE
        ? interpolate(Math.abs(y.get()), [0, AWAY * 3], [1, 0.3], 'clamp')
        : 1,
  }));
  return (
    <GestureDetector gesture={gesture}>
      <View style={[styles.window, styles.center]}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.dark, behind]} />
        <Animated.Image
          source={{ uri }}
          accessible
          accessibilityRole="image"
          accessibilityLabel={photo.name}
          resizeMode="contain"
          style={[{ width, height }, place]}
        />
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  window: { flex: 1, overflow: 'hidden' },
  center: { alignItems: 'center', justifyContent: 'center', gap: space.md },
  dark: { backgroundColor: colors.background },
  close: { position: 'absolute', right: space.md },
});
