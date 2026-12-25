interface Request {
  identifier: string;
  content: { title: string; body: string; data: Record<string, string> };
  /** Without a date it rings at once. */
  trigger: { type?: string; date?: Date; channelId: string };
}

/** The notifications of the system: what the user allowed and what is waiting for its time. */
export const system = {
  granted: false,
  canAskAgain: true,
  /** What the user answers when the system asks. */
  answer: true,
  exact: true,
  scheduled: new Map<string, Request>(),
  rung: [] as Request[],
  channels: [] as string[],
  badge: 0,
  shown: 0,
  /** Null when the app was built without the files of Apple or Google. */
  address: 'address-of-this-phone' as string | null,
  handler: null as null | ((notification: { request: Request }) => Promise<object>),
  reset() {
    Object.assign(system, {
      granted: false,
      canAskAgain: true,
      answer: true,
      exact: true,
      rung: [],
      channels: [],
      badge: 0,
      shown: 0,
      address: 'address-of-this-phone',
    });
    system.scheduled.clear();
  },
};

export const AndroidImportance = { HIGH: 6 };
export const SchedulableTriggerInputTypes = { DATE: 'date' };

export const setNotificationHandler = ({
  handleNotification,
}: {
  handleNotification: (typeof system)['handler'];
}) => {
  system.handler = handleNotification;
};
export const setNotificationChannelAsync = async (id: string) => void system.channels.push(id);
export const getPermissionsAsync = async () => ({
  granted: system.granted,
  canAskAgain: system.canAskAgain,
});
export const requestPermissionsAsync = async () => {
  system.granted = system.answer;
  if (!system.answer) system.canAskAgain = false;
  return getPermissionsAsync();
};
export const getExactAlarmPermissionsAsync = async () => ({ granted: system.exact });
export const requestExactAlarmPermissionsAsync = async () => {
  system.exact = system.answer;
  return { granted: system.exact };
};
export const getDevicePushTokenAsync = async () => {
  if (!system.address) throw new Error('Default FirebaseApp is not initialized');
  return { type: 'device', data: system.address };
};
export const getAllScheduledNotificationsAsync = async () => [...system.scheduled.values()];
export const scheduleNotificationAsync = async (request: Request) => {
  if (request.trigger.date) system.scheduled.set(request.identifier, request);
  else system.rung.push(request);
  return request.identifier;
};
export const cancelScheduledNotificationAsync = async (identifier: string) =>
  void system.scheduled.delete(identifier);
export const cancelAllScheduledNotificationsAsync = async () => system.scheduled.clear();
export const dismissAllNotificationsAsync = async () => {
  system.shown = 0;
};
export const setBadgeCountAsync = async (count: number) => {
  system.badge = count;
  return true;
};
export const getLastNotificationResponse = () => null;
export const clearLastNotificationResponse = () => undefined;
export const addNotificationResponseReceivedListener = () => ({ remove: () => undefined });
