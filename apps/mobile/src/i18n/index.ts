import type { Locale } from '@jarvis/types';
import { getLocales } from 'expo-localization';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { Platform } from 'react-native';
import { en } from './en';
import { it } from './it';

/** What JARVIS says to who prefers the «Lei». Where it is missing, the other form is good for both. */
type Formal = `${string}_formal${'' | '_one' | '_other'}`;
type Texts<T> = {
  [K in keyof T as K extends Formal ? never : K]: T[K] extends string ? string : Texts<T[K]>;
};
/** The Italian texts are the reference: a language that lacks one does not compile. */
export type Dictionary = Texts<typeof it>;

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation';
    resources: { translation: Dictionary };
  }
}

// Enough for Italian and English, on JavaScript engines that lack it.
if (typeof Intl.PluralRules === 'undefined') {
  Object.assign(Intl, {
    PluralRules: class {
      select = (count: number) => (count === 1 ? 'one' : 'other');
      resolvedOptions = () => ({ pluralCategories: ['one', 'other'] });
    },
  });
}

export const deviceLocale = (): Locale => (getLocales()[0]?.languageCode === 'en' ? 'en' : 'it');

if (Platform.OS === 'web') {
  // Screen readers choose the voice from here.
  i18next.on('languageChanged', (language) => {
    document.documentElement.lang = language;
  });
}

void i18next.use(initReactI18next).init({
  resources: { it: { translation: it }, en: { translation: en } },
  lng: deviceLocale(),
  fallbackLng: 'it',
  interpolation: { escapeValue: false },
  initAsync: false,
});

/** What the voices and the ears of a device call the language of the app. */
export const voiceLanguage = (language = i18next.language) =>
  language === 'en' ? 'en-US' : 'it-IT';

export { i18next as i18n };
export const t = i18next.t.bind(i18next);
export { useTranslation } from 'react-i18next';
