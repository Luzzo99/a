/** Browsers cannot keep a notification for later. */
export const syncReminders = (): Promise<void> => Promise.resolve();
export const areExact = (): Promise<boolean> => Promise.resolve(true);
export const makeExact = (): Promise<void> => Promise.resolve();
