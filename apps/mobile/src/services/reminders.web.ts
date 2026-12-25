import { registerPush } from './push';

/** Browsers cannot keep a notification for later: their reminders come from the server. */
export const syncReminders = async (): Promise<void> => void (await registerPush({ ask: false }));
export const areExact = (): Promise<boolean> => Promise.resolve(true);
export const makeExact = (): Promise<void> => Promise.resolve();
