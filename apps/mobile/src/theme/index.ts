import type { TextStyle } from 'react-native';

export const colors = {
  background: '#03060C',
  surface: '#071120',
  raised: '#0C1B2F',
  pressed: '#122842',
  line: 'rgba(84, 190, 255, 0.16)',
  lineStrong: 'rgba(84, 190, 255, 0.36)',
  text: '#E6F4FF',
  muted: '#94B1CD',
  faint: '#7290B0',
  cyan: '#4FE3FF',
  blue: '#2F7BFF',
  accentSoft: 'rgba(79, 227, 255, 0.11)',
  onAccent: '#02131C',
  success: '#46D9A0',
  warning: '#FFBE5C',
  danger: '#FF7A8A',
  dangerSoft: 'rgba(255, 122, 138, 0.12)',
  warningSoft: 'rgba(255, 190, 92, 0.12)',
  scrim: 'rgba(1, 3, 8, 0.76)',
} as const;

/**
 * The series of a chart, always in this order. Chosen so that they stay apart also for who does not see
 * all the colours, and stand out on `surface`: a different one has to be checked again.
 */
export const series = ['#1FA9D6', '#E76624', '#8F80EE', '#D28E05'] as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 36 } as const;
/** The corners are those of an instrument: only what is touched like a key is round. */
export const radius = { xs: 3, sm: 5, md: 8, lg: 8, xl: 12, full: 999 } as const;
/** Content stays readable on tablets and in the browser. */
export const MAX_WIDTH = 720;
/** Between the content of a page and the edges of the screen. */
export const PAGE_MARGIN = space.lg + 2;

export const fonts = {
  light: 'SairaSemiCondensed_300Light',
  regular: 'SairaSemiCondensed_500Medium',
  semibold: 'SairaSemiCondensed_600SemiBold',
} as const;

/** Saira gives titles, figures and readings their character; running text uses the font of the system. */
/**
 * A line of the font of the titles, as high as its letters ask. In a lower one an iPhone writes them
 * off centre and cuts the accents of the capitals.
 */
export const titleLine = (fontSize: number) => ({
  fontSize,
  lineHeight: Math.ceil(fontSize * 1.574),
});

export const typography = {
  display: { fontFamily: fonts.light, ...titleLine(34), letterSpacing: 0.2 },
  title: { fontFamily: fonts.semibold, ...titleLine(23), letterSpacing: 0.3 },
  heading: { fontFamily: fonts.semibold, ...titleLine(18), letterSpacing: 0.4 },
  figure: { fontFamily: fonts.light, ...titleLine(32), letterSpacing: 0.2 },
  body: { fontSize: 16, lineHeight: 24 },
  callout: { fontSize: 15, lineHeight: 21 },
  label: { fontSize: 14, lineHeight: 19, fontWeight: '600' },
  caption: { fontSize: 13, lineHeight: 18 },
  /** The name of an instrument, above what it reads. */
  tag: {
    fontFamily: fonts.regular,
    ...titleLine(12),
    letterSpacing: 1.3,
    textTransform: 'uppercase',
  },
} as const satisfies Record<string, TextStyle>;
export type TextVariant = keyof typeof typography;
