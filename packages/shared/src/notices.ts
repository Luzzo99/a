import type { NotificationKind, NotificationSettings } from '@jarvis/types';

const SETTING_OF: Record<
  NotificationKind,
  Exclude<keyof NotificationSettings, 'quietHours'> | null
> = {
  approval: 'approvals',
  goal: 'goals',
  computer: 'goals',
  reminder: 'reminders',
  security: 'security',
  answer: 'goals',
  device_command: null,
};

/** Whether the user wants to be told of things of this kind when they are not looking for them. */
export function wantsNotice(settings: NotificationSettings, kind: NotificationKind): boolean {
  const setting = SETTING_OF[kind];
  return setting === null || settings[setting];
}

/** Whether it is one of the hours when the user wants silence, by the clock of where they live. */
export function isQuietTime(
  settings: NotificationSettings['quietHours'],
  now: Date,
  timezone: string,
): boolean {
  if (!settings.enabled || settings.start === settings.end) return false;
  const time = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: timezone,
  }).format(now);
  return settings.start < settings.end
    ? time >= settings.start && time < settings.end
    : time >= settings.start || time < settings.end;
}
