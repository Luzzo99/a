import { addressFor } from '@jarvis/shared';
import { API, type Personality } from '@jarvis/types';
import { i18n, useTranslation } from '@/i18n';
import { useApi } from './query';
import { useSession } from './session';
import { currentSettings, useSettings } from './settings';

/**
 * How JARVIS speaks to the person: what he calls them and, for the Italian texts that have one, the
 * polite form. To be given to `t` for what he says, not for what is written on the buttons.
 */
export type Manners = {
  name: string;
  context: 'formal' | undefined;
};

const mannersFor = (
  { address, formal }: Personality,
  displayName: string,
  language: string,
): Manners => ({
  name: addressFor(address, displayName, language === 'en' ? 'en' : 'it'),
  context: formal ? 'formal' : undefined,
});

export function useManners(): Manners {
  const { i18n: texts } = useTranslation();
  const { personality } = useSettings();
  const displayName = useSession((state) => state.user?.displayName) ?? '';
  return mannersFor(personality, displayName, texts.language);
}

export const currentManners = (): Manners =>
  mannersFor(
    currentSettings().personality,
    useSession.getState().user?.displayName ?? '',
    i18n.language,
  );

/** The greeting for this hour of the day, where the person is. */
export function greetingKey() {
  const timeZone = useSession.getState().user?.timezone;
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { hour: '2-digit', timeZone }).format(new Date()),
  );
  if (hour >= 5 && hour < 13) return 'home.morning' as const;
  return hour >= 13 && hour < 18 ? ('home.afternoon' as const) : ('home.evening' as const);
}

/** The greeting to show: a blank until it is known what to call the person. */
export function useGreeting(): string {
  const { t } = useTranslation();
  const manners = useManners();
  const { isLoading } = useApi(API.getSettings);
  return isLoading ? ' ' : t(greetingKey(), manners);
}
