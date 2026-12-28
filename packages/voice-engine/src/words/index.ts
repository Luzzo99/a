import type { Locale } from '@jarvis/types';
import { inEnglish } from './english.ts';
import { inItalian } from './italian.ts';

/**
 * Writes in words what the voice would read wrong: numbers, hours, dates, prices, measures, initials
 * and signs. A voice that works by itself knows the sounds of letters, not what stands behind them.
 */
export const inWords = (text: string, language: Locale): string =>
  text
    .split('\n')
    .map((line) => (language === 'it' ? inItalian(line) : inEnglish(line)).trim())
    .filter(Boolean)
    // Who goes to a new line has finished what they were saying.
    .map((line, index, { length }) =>
      index === length - 1 || /[.!?…,;:]["'”’»)]*$/.test(line) ? line : `${line}.`,
    )
    .join(' ')
    .replace(/\s+/g, ' ');
