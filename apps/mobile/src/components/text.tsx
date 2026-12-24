import { Text as NativeText, type TextProps, type TextStyle } from 'react-native';
import { colors, typography, type TextVariant } from '@/theme';

type Tone = 'text' | 'muted' | 'faint' | 'cyan' | 'success' | 'warning' | 'danger' | 'onAccent';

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
      {...props}
      style={[typography[variant], { color: colors[tone] }, align && { textAlign: align }, style]}
    />
  );
}
