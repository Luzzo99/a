import { API } from '@jarvis/types';
import * as Application from 'expo-application';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { t } from '@/i18n';
import { api } from './session';

export type PushState = 'on' | 'off' | 'blocked' | 'unavailable';

Notifications.setNotificationHandler({
  // With the app open the same notification is shown inside it, by the event of the server.
  handleNotification: async () => ({
    shouldShowBanner: false,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: true,
  }),
});

export async function pushState(): Promise<PushState> {
  if (!Device.isDevice) return 'unavailable';
  const { granted, canAskAgain } = await Notifications.getPermissionsAsync();
  return granted ? 'on' : canAskAgain ? 'off' : 'blocked';
}

/** Gives the server the address of this phone, which can change at every start. */
export async function registerPush({ ask }: { ask: boolean }): Promise<PushState> {
  let state = await pushState();
  if (state === 'off' && ask) {
    if (Platform.OS === 'android') {
      // Android shows the request only when a channel exists.
      await Notifications.setNotificationChannelAsync('default', {
        name: t('notifications.title'),
        importance: Notifications.AndroidImportance.HIGH,
      });
    }
    state = (await Notifications.requestPermissionsAsync()).granted ? 'on' : await pushState();
  }
  if (state !== 'on') return state;
  const { data } = await Notifications.getDevicePushTokenAsync();
  if (Platform.OS === 'ios') {
    const environment = await Application.getIosPushNotificationServiceEnvironmentAsync();
    await api.call(API.registerPushDevice, {
      body: { provider: 'apns', token: String(data), environment: environment ?? 'production' },
    });
  } else {
    await api.call(API.registerPushDevice, { body: { provider: 'fcm', token: String(data) } });
  }
  return 'on';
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
