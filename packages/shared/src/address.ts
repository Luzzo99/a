import type { Locale } from '@jarvis/types';

interface Title extends Record<Locale, string> {
  gender: 'male' | 'female';
}
/** The same courtesies in every language. */
const TITLES: Title[] = [
  { it: 'signore', en: 'sir', gender: 'male' },
  { it: 'signora', en: 'madam', gender: 'female' },
];

const titleIn = (address: string): Title | undefined =>
  TITLES.find(({ it, en }) => [it, en].includes(address.trim().toLowerCase()));

/** Whether what a person wants to be called tells how to speak of them. */
export const genderIn = (address: string): Title['gender'] | null =>
  titleIn(address)?.gender ?? null;

/** What JARVIS calls somebody in a language: as they have chosen, otherwise by first name. */
export function addressFor(address: string, displayName: string, locale: Locale): string {
  const [firstName = ''] = displayName.trim().split(/\s+/);
  return titleIn(address)?.[locale] ?? (address.trim() || firstName);
}
