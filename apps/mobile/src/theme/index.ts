import type { TextStyle } from 'react-native';

export const colors = {
  background: '#050914',
  surface: '#0B1222',
  raised: '#121C31',
  pressed: '#1A2742',
  line: 'rgba(125, 175, 255, 0.14)',
  lineStrong: 'rgba(125, 175, 255, 0.30)',
  text: '#EAF2FF',
  muted: '#9BADC9',
  faint: '#7588A8',
  cyan: '#49D9F8',
  blue: '#3D7BFF',
  accentSoft: 'rgba(73, 217, 248, 0.12)',
  onAccent: '#03131C',
  success: '#46D9A0',
  warning: '#FFBE5C',
  danger: '#FF7A8A',
  dangerSoft: 'rgba(255, 122, 138, 0.12)',
  warningSoft: 'rgba(255, 190, 92, 0.12)',
  scrim: 'rgba(2, 5, 12, 0.72)',
} as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 36 } as const;
export const radius = { sm: 10, md: 14, lg: 20, xl: 28, full: 999 } as const;
/** Content stays readable on tablets and in the browser. */
export const MAX_WIDTH = 720;

export const fonts = {
  light: 'Sora_300Light',
  regular: 'Sora_400Regular',
  semibold: 'Sora_600SemiBold',
} as const;

/** Sora gives titles and figures their character; running text uses the font of the system. */
export const typography = {
  display: { fontFamily: fonts.light, fontSize: 32, lineHeight: 40, letterSpacing: -0.6 },
  title: { fontFamily: fonts.semibold, fontSize: 21, lineHeight: 28, letterSpacing: -0.3 },
  heading: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 22 },
  figure: { fontFamily: fonts.light, fontSize: 28, lineHeight: 34, letterSpacing: -0.4 },
  body: { fontSize: 16, lineHeight: 24 },
  callout: { fontSize: 15, lineHeight: 21 },
  label: { fontSize: 14, lineHeight: 19, fontWeight: '600' },
  caption: { fontSize: 13, lineHeight: 18 },
} as const satisfies Record<string, TextStyle>;
export type TextVariant = keyof typeof typography;
