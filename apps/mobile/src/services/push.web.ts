import { API } from '@jarvis/types';
import { readCapabilities } from './capabilities';
import type { PushState } from './push';
import { api, onSessionEnd } from './session';

export type { PushState } from './push';

type Data = Record<string, string>;

/** The notification whose touch opened this page: its data are written in the address (sw.js). */
let opener: Data | null = Object.fromEntries(new URLSearchParams(window.location.hash.slice(1)));
if (opener.screen) window.history.replaceState(null, '', window.location.pathname);
else opener = null;

/** Safari on a phone gives the notifications only to the pages opened from the home screen. */
function needsHomeScreen(): boolean {
  const { userAgent, maxTouchPoints } = navigator;
  // An iPad says it is a Mac, but no Mac has a touch screen.
  const isApple = /iPhone|iPad/.test(userAgent) || (/Mac/.test(userAgent) && maxTouchPoints > 1);
  return isApple && !window.matchMedia('(display-mode: standalone)').matches;
}

/** Of this session. */
let registration: Promise<void> | undefined;

/** Gives the server the address of this browser. */
async function register(key: string): Promise<void> {
  await navigator.serviceWorker.register('/sw.js');
  const { pushManager } = await navigator.serviceWorker.ready;
  const options = { userVisibleOnly: true, applicationServerKey: key };
  const subscription = await pushManager.subscribe(options).catch(async (error: unknown) => {
    // The key of the server can have changed since the last time.
    const old = await pushManager.getSubscription();
    if (!old) throw error;
    await old.unsubscribe();
    return pushManager.subscribe(options);
  });
  await api.call(API.registerPushDevice, {
    body: { provider: 'web', token: JSON.stringify(subscription) },
  });
}

export async function registerPush({ ask }: { ask: boolean }): Promise<PushState> {
  // Safari shows the request only if nothing comes between the press and this.
  if (ask) await Notification.requestPermission();
  const { push } = await readCapabilities();
  if (!push.web) return 'unavailable';
  if (!('PushManager' in window)) return needsHomeScreen() ? 'homeScreen' : 'unavailable';
  if (Notification.permission === 'denied') return 'blocked';
  if (Notification.permission === 'default') return 'off';
  registration ??= register(push.web);
  try {
    await registration;
    return 'on';
  } catch {
    registration = undefined;
    return 'unavailable';
  }
}

export const pushState = (): Promise<PushState> => registerPush({ ask: false });

/** Tells which notification the user has touched, including the one that opened the page. */
export function onNotificationTap(open: (data: Data) => void): () => void {
  if (opener) open(opener);
  opener = null;
  const handle = ({ data }: MessageEvent<{ touched?: Data }>) => data.touched && open(data.touched);
  const worker = 'serviceWorker' in navigator ? navigator.serviceWorker : undefined;
  worker?.addEventListener('message', handle);
  return () => worker?.removeEventListener('message', handle);
}

/** On the icon of the page, when it is on the home screen. */
export function setBadge(count: number): void {
  if ('setAppBadge' in navigator) void navigator.setAppBadge(count).catch(() => undefined);
}

// What is still shown on the phone belongs to who has just left.
onSessionEnd(() => {
  if (!registration) return;
  registration = undefined;
  setBadge(0);
  void navigator.serviceWorker.ready
    .then((worker) => worker.getNotifications())
    .then((shown) => shown.forEach((notification) => notification.close()));
});
