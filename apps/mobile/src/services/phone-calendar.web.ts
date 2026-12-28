import type { PhoneEvent } from './phone-calendar';

export type { PhoneEvent } from './phone-calendar';

/** Browsers have no access to the calendars of the phone. */
export const canReadPhoneCalendar = (): Promise<boolean> => Promise.resolve(false);
export const readPhoneCalendar = (): Promise<PhoneEvent[]> => Promise.resolve([]);
