import { API, DEFAULT_SETTINGS, type UserSettings } from '@jarvis/types';
import { showError } from '@/stores/feedback';
import { call, keyOf, queryClient, refresh, useApi } from './query';

export const useSettings = (): UserSettings => useApi(API.getSettings).data ?? DEFAULT_SETTINGS;

/** Shows the change at once and takes it back if the server refuses it. */
export async function saveSettings(change: Partial<UserSettings>): Promise<void> {
  const key = keyOf(API.getSettings);
  const before = queryClient.getQueryData<UserSettings>(key);
  if (before) queryClient.setQueryData(key, { ...before, ...change });
  try {
    queryClient.setQueryData(key, await call(API.updateSettings, { body: change }));
    refresh(API.getDashboard);
  } catch (error) {
    if (before) queryClient.setQueryData(key, before);
    showError(error);
  }
}
