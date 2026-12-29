import { API } from '@jarvis/types';
import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { isShown } from '@/hooks/use-shown-here';
import { startBackgroundRefresh } from '@/services/background';
import { firstTimeAsking, useNeedsConsent } from '@/services/consent';
import { runDeviceCommands } from '@/services/device-bridge';
import { followUserEvents, onUserEvent } from '@/services/events';
import { followHost } from '@/services/host';
import { hrefOf } from '@/services/links';
import { onNotificationTap, setBadge } from '@/services/push';
import { useApi } from '@/services/query';
import { syncReminders } from '@/services/reminders';
import { saidAlready } from '@/services/said';
import { useSession } from '@/services/session';
import { prepareVoiceAtFirstPress } from '@/services/sound';
import { loadDeviceVoice } from '@/services/voice/device-voice';
import { tell } from '@/services/voice/notices';

/** What runs, without showing anything, for as long as somebody is signed in. */
export function SignedIn() {
  const router = useRouter();
  const unread = useApi(API.getDashboard).data?.unreadNotifications;
  // How JARVIS tells what happens depends on them, whatever page is open.
  useApi(API.getSettings);
  const userId = useSession((state) => state.user?.id);
  const needsConsent = useNeedsConsent();
  useEffect(() => {
    if (!needsConsent || !userId) return;
    void firstTimeAsking(userId).then((first) => first && router.push('/consent'));
  }, [needsConsent, userId, router]);
  useEffect(() => followUserEvents(), []);
  useEffect(() => followHost(), []);
  useEffect(
    () =>
      onUserEvent((event) => {
        if (event.type !== 'notification.created') return;
        const { notification } = event;
        if (isShown(notification)) return;
        const { kind, data } = notification;
        const about = data.appointmentId ?? data.automationId ?? '';
        const href = hrefOf(data);
        void tell(notification, {
          // This phone may have rung for it by itself: then only the voice is missing.
          isWritten: kind === 'reminder' && saidAlready(about, 'server'),
          ...(href && { open: () => router.push(href) }),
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
    const wake = () => void syncReminders().catch(() => undefined);
    wake();
    void runDeviceCommands();
    void startBackgroundRefresh().catch(() => undefined);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') wake();
    });
    return () => subscription.remove();
  }, []);
  useEffect(() => prepareVoiceAtFirstPress(), []);
  // A device that does not list its voices speaks all the same.
  useEffect(() => void loadDeviceVoice().catch(() => undefined), []);
  useEffect(() => {
    if (unread !== undefined) setBadge(unread);
  }, [unread]);
  return null;
}
