import { API } from '@jarvis/types';
import * as Application from 'expo-application';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { t } from '@/i18n';
import { saidAlready } from './said';
import { api, onSessionEnd, publicApi } from './session';

/**
 * `reminders`: the server cannot reach this phone, which rings by itself for the reminders.
 * `homeScreen`: this page would receive them if it was opened from the home screen of the phone.
 */
export type PushState = 'on' | 'reminders' | 'off' | 'blocked' | 'homeScreen' | 'unavailable';

Notifications.setNotificationHandler({
  // With the app open, what the server sends is shown inside it, by its event. The reminders of
  // this phone ring, unless that event has been quicker.
  handleNotification: async ({ request }) => {
    const { onPhone, automationId } = request.content.data ?? {};
    const rings = onPhone === 'true' && !saidAlready(String(automationId), 'phone');
    return {
      shouldShowBanner: rings,
      shouldShowList: true,
      shouldPlaySound: rings,
      shouldSetBadge: true,
    };
  },
});

/** Whether the server has the address of this phone. */
let reachable = false;

export async function pushState(): Promise<PushState> {
  const { granted, canAskAgain } = await Notifications.getPermissionsAsync();
  if (granted) return reachable ? 'on' : 'reminders';
  return canAskAgain ? 'off' : 'blocked';
}

export async function registerPush({ ask }: { ask: boolean }): Promise<PushState> {
  if (Platform.OS === 'android') {
    // Android shows the request, and the notifications, only when a channel exists.
    await Notifications.setNotificationChannelAsync('default', {
      name: t('notifications.title'),
      importance: Notifications.AndroidImportance.HIGH,
    });
  }
  let state = await pushState();
  if (state === 'off' && ask) {
    await Notifications.requestPermissionsAsync();
    state = await pushState();
  }
  if (state !== 'on' && state !== 'reminders') return state;
  // An app built without the files of Apple or Google has no address to give.
  reachable = await sendAddress().catch(() => false);
  return pushState();
}

/** Gives the server the address of this phone, which can change at every start. */
async function sendAddress(): Promise<boolean> {
  if (!Device.isDevice) return false;
  const { push } = await publicApi.call(API.getCapabilities);
  if (!push[Platform.OS === 'ios' ? 'ios' : 'android']) return false;
  const { data } = await Notifications.getDevicePushTokenAsync();
  if (Platform.OS === 'ios') {
    const environment = await Application.getIosPushNotificationServiceEnvironmentAsync();
    await api.call(API.registerPushDevice, {
      body: { provider: 'apns', token: String(data), environment: environment ?? 'production' },
    });
  } else {
    await api.call(API.registerPushDevice, { body: { provider: 'fcm', token: String(data) } });
  }
  return true;
}

/** Tells which notification the user has touched, including the one that opened the app. */
export function onNotificationTap(open: (data: Record<string, string>) => void): () => void {
  const handle = (response: Notifications.NotificationResponse) => {
    Notifications.clearLastNotificationResponse();
    const data = response.notification.request.content.data ?? {};
    open(Object.fromEntries(Object.entries(data).map(([key, value]) => [key, String(value)])));
  };
  const last = Notifications.getLastNotificationResponse();
  if (last) handle(last);
  const subscription = Notifications.addNotificationResponseReceivedListener(handle);
  return () => subscription.remove();
}

export const setBadge = (count: number): void =>
  void Notifications.setBadgeCountAsync(count).catch(() => undefined);

// What is still shown on the phone belongs to who has just left.
onSessionEnd(() => {
  reachable = false;
  setBadge(0);
  void Notifications.dismissAllNotificationsAsync().catch(() => undefined);
});
