import { API, type UpcomingReminder } from '@jarvis/types';
import * as Notifications from 'expo-notifications';
import { registerPush } from './push';
import { onRefresh } from './query';
import { saidSince } from './said';
import { api, onSessionEnd } from './session';

type Words = Pick<Notifications.NotificationContent, 'title' | 'body' | 'data'>;

const PREFIX = 'reminder';
/** Several changes in a row become one update. */
const DELAY_MS = 1_500;

/**
 * Has this phone ring by itself for the next reminders, when the server has no way to reach it
 * while the app is closed. It works without a network too.
 */
async function sync(): Promise<void> {
  const state = await registerPush({ ask: false });
  if (state !== 'on' && state !== 'reminders') return;
  const items = state === 'on' ? [] : (await api.call(API.listUpcomingReminders)).items;
  // Those prepared without the permission to be exact are prepared again once it is given.
  const kind = `${PREFIX}:${(await areExact()) ? 'exact' : 'about'}`;
  const missing = new Map(
    items.map((item) => [`${kind}:${item.kind}:${item.id}:${item.at}`, item]),
  );
  for (const { identifier, content } of await Notifications.getAllScheduledNotificationsAsync()) {
    if (!identifier.startsWith(PREFIX)) continue;
    const item = missing.get(identifier);
    if (item && item.title === content.title && item.message === content.body) {
      missing.delete(identifier);
      continue;
    }
    await Notifications.cancelScheduledNotificationAsync(identifier);
    const { id = '', at = '' } = content.data as Partial<Record<string, string>>;
    const time = Date.parse(at);
    // Android can be late by minutes: who opens the app in the meantime must hear it all the same.
    if (time <= Date.now() && !saidSince(id, time)) await ring(identifier, content, time);
  }
  for (const [identifier, item] of missing) {
    await ring(identifier, wordsOf(item), Date.parse(item.at));
  }
}

const wordsOf = ({ kind, id, title, message, at, day }: UpcomingReminder): Words => ({
  title,
  body: message,
  data: { screen: kind === 'reminder' ? 'automations' : 'agenda', id, at, day, onPhone: 'true' },
});

/** At its time, or now if it has passed. */
async function ring(identifier: string, words: Words, time: number): Promise<void> {
  const { title, body, data } = words;
  const channelId = 'default';
  await Notifications.scheduleNotificationAsync({
    identifier,
    content: { title, body, data, sound: true },
    trigger:
      time > Date.now()
        ? {
            type: Notifications.SchedulableTriggerInputTypes.DATE,
            date: new Date(time),
            channelId,
          }
        : { channelId },
  });
}

/** Android rings at the exact minute only for the apps that the user allows to. */
export const areExact = async (): Promise<boolean> =>
  (await Notifications.getExactAlarmPermissionsAsync()).granted;

/** Opens the page of the system where the user can allow it. */
export async function makeExact(): Promise<void> {
  await Notifications.requestExactAlarmPermissionsAsync();
}

let last: Promise<void> = Promise.resolve();
/** One at a time: two together would undo each other's work. */
export function syncReminders(): Promise<void> {
  const next = last.then(sync);
  last = next.catch(() => undefined);
  return next;
}

let timer: ReturnType<typeof setTimeout> | undefined;
for (const source of [API.listAutomations, API.getAgenda]) {
  onRefresh(source, () => {
    clearTimeout(timer);
    timer = setTimeout(() => void syncReminders().catch(() => undefined), DELAY_MS);
  });
}

// They belong to who has just left.
onSessionEnd(() => {
  clearTimeout(timer);
  void last.then(() => Notifications.cancelAllScheduledNotificationsAsync()).catch(() => undefined);
});
