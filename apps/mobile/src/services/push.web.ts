import type { PushState } from './push';

export type { PushState } from './push';

/** In a browser the notifications arrive only while the page is open, through the events. */
export const pushState = (): Promise<PushState> => Promise.resolve('unavailable');
export const registerPush = (_options: { ask: boolean }): Promise<PushState> => pushState();
export const onNotificationTap =
  (_open: (data: Record<string, string>) => void): (() => void) =>
  () =>
    undefined;
export const setBadge = (_count: number): void => undefined;
