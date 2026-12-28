import { API } from '@jarvis/types';
import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { isShown } from '@/hooks/use-shown-here';
import { startBackgroundRefresh } from '@/services/background';
import { firstTimeAsking, useNeedsConsent } from '@/services/consent';
import { runDeviceCommands } from '@/services/device-bridge';
import { followUserEvents, onUserEvent } from '@/services/events';
import { hrefOf } from '@/services/links';
import { onNotificationTap, setBadge } from '@/services/push';
import { useApi } from '@/services/query';
import { syncReminders } from '@/services/reminders';
import { saidAlready } from '@/services/said';
import { useSession } from '@/services/session';
import { prepareSoundAtFirstPress } from '@/services/sound';
import { loadDeviceVoice } from '@/services/voice/device-voice';
import { showToast } from '@/stores/feedback';

/** What runs, without showing anything, for as long as somebody is signed in. */
export function SignedIn() {
  const router = useRouter();
  const unread = useApi(API.getDashboard).data?.unreadNotifications;
  const speakReplies = useApi(API.getSettings).data?.voice.speakReplies ?? false;
  const userId = useSession((state) => state.user?.id);
  const needsConsent = useNeedsConsent();
  useEffect(() => {
    if (!needsConsent || !userId) return;
    void firstTimeAsking(userId).then((first) => first && router.push('/consent'));
  }, [needsConsent, userId, router]);
  useEffect(() => followUserEvents(), []);
  useEffect(
    () =>
      onUserEvent((event) => {
        if (event.type !== 'notification.created') return;
        const { kind, title, body, data } = event.notification;
        if (isShown(event.notification)) return;
        const about = data.appointmentId ?? data.automationId ?? '';
        if (kind === 'reminder' && saidAlready(about, 'server')) return;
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
    const wake = () => void syncReminders().catch(() => undefined);
    wake();
    void runDeviceCommands();
    void startBackgroundRefresh().catch(() => undefined);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') wake();
    });
    return () => subscription.remove();
  }, []);
  useEffect(() => (speakReplies ? prepareSoundAtFirstPress() : undefined), [speakReplies]);
  useEffect(() => void loadDeviceVoice(), []);
  useEffect(() => {
    if (unread !== undefined) setBadge(unread);
  }, [unread]);
  return null;
}
