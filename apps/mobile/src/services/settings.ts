import { API, DEFAULT_SETTINGS, type UserSettings } from '@jarvis/types';
import { showError } from '@/stores/feedback';
import { call, keyOf, queryClient, refresh, useApi } from './query';

type Parts = Pick<UserSettings, 'voice' | 'personality' | 'notifications'>;
/** Of these parts it is enough to say what changes. */
type Change = Partial<Omit<UserSettings, keyof Parts>> & {
  [Part in keyof Parts]?: Partial<Parts[Part]>;
};

export const useSettings = (): UserSettings => useApi(API.getSettings).data ?? DEFAULT_SETTINGS;

/** For what does not follow their changes: a voice about to start, for example. */
export const currentSettings = (): UserSettings =>
  queryClient.getQueryData<UserSettings>(keyOf(API.getSettings)) ?? DEFAULT_SETTINGS;

/** Until then the defaults are in their place: they are not what the person has chosen. */
export const knowsSettings = (): boolean =>
  queryClient.getQueryData<UserSettings>(keyOf(API.getSettings)) !== undefined;

const complete = (
  { voice, personality, notifications }: UserSettings,
  change: Change,
): Partial<UserSettings> => {
  const {
    voice: newVoice,
    personality: newPersonality,
    notifications: newNotices,
    ...rest
  } = change;
  return {
    ...rest,
    ...(newVoice && { voice: { ...voice, ...newVoice } }),
    ...(newPersonality && { personality: { ...personality, ...newPersonality } }),
    ...(newNotices && { notifications: { ...notifications, ...newNotices } }),
  };
};

let changes = 0;

/** Shows the change at once and takes it back if the server refuses it. */
export async function saveSettings(change: Change): Promise<void> {
  const key = keyOf(API.getSettings);
  changes += 1;
  const number = changes;
  let before: UserSettings | undefined;
  try {
    // An older answer still on its way would take the change back.
    await queryClient.cancelQueries({ queryKey: key });
    before = queryClient.getQueryData<UserSettings>(key) ?? (await call(API.getSettings));
    const body = complete(before, change);
    queryClient.setQueryData(key, { ...before, ...body });
    const after = await call(API.updateSettings, { body });
    // Of several changes in a row only the last answer has them all.
    if (number === changes) queryClient.setQueryData(key, after);
    refresh(API.getDashboard);
  } catch (error) {
    if (before) queryClient.setQueryData(key, before);
    refresh(API.getSettings);
    showError(error);
  }
}
