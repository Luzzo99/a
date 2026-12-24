import { API } from '@jarvis/types';
import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { runDeviceCommands } from '@/services/device-bridge';
import { followUserEvents, onUserEvent } from '@/services/events';
import { hrefOf } from '@/services/links';
import { onNotificationTap, registerPush, setBadge } from '@/services/push';
import { useApi } from '@/services/query';
import { showToast } from '@/stores/feedback';

/** What runs, without showing anything, for as long as somebody is signed in. */
export function SignedIn() {
  const router = useRouter();
  const unread = useApi(API.getDashboard).data?.unreadNotifications;
  useApi(API.getSettings);
  useEffect(() => followUserEvents(), []);
  useEffect(
    () =>
      onUserEvent((event) => {
        if (event.type !== 'notification.created') return;
        const { title, body, data } = event.notification;
        const href = hrefOf(data);
        showToast(body ? `${title}\n${body}` : title, {
          ...(href ? { onPress: () => router.push(href) } : {}),
        });
      }),
    [router],
  );
  useEffect(
    () =>
      onNotificationTap((data) => {
        const href = hrefOf(data);
        if (href) router.push(href);
      }),
    [router],
  );
  useEffect(() => {
    void registerPush({ ask: false }).catch(() => undefined);
    void runDeviceCommands();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void runDeviceCommands();
    });
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    if (unread !== undefined) setBadge(unread);
  }, [unread]);
  return null;
}
