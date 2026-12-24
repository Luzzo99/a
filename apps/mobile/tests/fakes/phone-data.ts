/** The calendar and the contacts of the phone. */
export const phone = {
  calendarAllowed: true,
  contactsAllowed: true,
  /** What the user answers when the system asks. */
  answer: true,
  calendars: [] as {
    id: string;
    title: string;
    isPrimary: boolean;
    allowsModifications: boolean;
    createEvent: (event: object) => Promise<void>;
  }[],
  events: [] as { title: string; startDate: Date; endDate: Date; calendarId: string }[],
  created: [] as { calendar: string; event: object }[],
  contacts: [] as {
    fullName?: string;
    phones?: { number?: string }[];
    emails?: { address?: string }[];
  }[],
  searches: [] as object[],
  addCalendar(title: string, { isPrimary = false, allowsModifications = true } = {}) {
    phone.calendars.push({
      id: `id of ${title}`,
      title,
      isPrimary,
      allowsModifications,
      createEvent: async (event) => void phone.created.push({ calendar: title, event }),
    });
  },
  reset() {
    Object.assign(phone, { calendarAllowed: true, contactsAllowed: true, answer: true });
    for (const list of [
      phone.calendars,
      phone.events,
      phone.created,
      phone.contacts,
      phone.searches,
    ]) {
      list.length = 0;
    }
  },
};

export const calendar = {
  EntityTypes: { EVENT: 'event' },
  getCalendars: async () => phone.calendars,
  listEvents: async (_calendars: unknown, from: Date, to: Date) =>
    phone.events.filter((event) => event.endDate >= from && event.startDate <= to),
  getCalendarPermissions: async () => ({ granted: phone.calendarAllowed }),
  requestCalendarPermissions: async () => ({
    granted: (phone.calendarAllowed = phone.answer),
  }),
};

export const contacts = {
  ContactField: { FULL_NAME: 'fullName', PHONES: 'phones', EMAILS: 'emails' },
  Contact: {
    getAllDetails: async (_fields: string[], options: { name: string; limit: number }) => {
      phone.searches.push(options);
      return phone.contacts.slice(0, options.limit);
    },
  },
  getPermissionsAsync: async () => ({ granted: phone.contactsAllowed }),
  requestPermissionsAsync: async () => ({ granted: (phone.contactsAllowed = phone.answer) }),
};
