import {
  Text as NativeText,
  useWindowDimensions,
  type TextProps,
  type TextStyle,
} from 'react-native';
import { colors, typography, type TextVariant } from '@/theme';

type Tone = 'text' | 'muted' | 'faint' | 'cyan' | 'success' | 'warning' | 'danger' | 'onAccent';

/**
 * How much the setting of the system can enlarge a text. It would reach three times, for which a phone has
 * no room: twice is what accessibility asks for.
 */
export const MAX_SCALE = 2;
/** What is already large needs less. */
const LESS: Partial<Record<TextVariant, number>> = { display: 1.3, figure: 1.3, title: 1.7 };
/** Where the room is always the same: a bar, a badge, a day of the calendar. */
export const FIXED_ROOM = 1.3;

/** How much larger than usual the text is. */
export const useTextScale = () => Math.min(MAX_SCALE, Math.max(1, useWindowDimensions().fontScale));
/** Whether the text is so large that what usually stands side by side has to go one under the other. */
export const useLargeText = () => useTextScale() > 1.2;

export function Text({
  variant = 'body',
  tone = 'text',
  align,
  style,
  ...props
}: TextProps & { variant?: TextVariant; tone?: Tone; align?: TextStyle['textAlign'] }) {
  return (
    <NativeText
      {...(variant === 'title' || variant === 'display' ? { role: 'heading' as const } : {})}
      maxFontSizeMultiplier={LESS[variant] ?? MAX_SCALE}
      {...props}
      style={[typography[variant], { color: colors[tone] }, align && { textAlign: align }, style]}
    />
  );
}
