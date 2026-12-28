import { z } from 'zod';
import { DateSchema, IdSchema, TimestampSchema, TimezoneSchema } from './common';
import { TodoPrioritySchema, TodoSchema } from './work';

// --- Appointments ------------------------------------------------------------

/** In a month, or in a year, without that day it is the last day of the month. */
export const RepeatSchema = z.enum(['daily', 'weekdays', 'weekly', 'monthly', 'yearly']);
export type Repeat = z.infer<typeof RepeatSchema>;

const DAY_MINUTES = 1_440;
export const MAX_NOTICE_MINUTES = 28 * DAY_MINUTES;

/** An engagement of the user, kept by JARVIS itself: the agenda needs no other calendar. */
export const AppointmentSchema = z.object({
  id: IdSchema,
  title: z.string(),
  notes: z.string(),
  location: z.string(),
  /** The first time, when it repeats. */
  startsAt: TimestampSchema,
  endsAt: TimestampSchema,
  /** From midnight to midnight, in `timezone`. */
  allDay: z.boolean(),
  /** The clock it follows: at nine it stays at nine when daylight saving comes. */
  timezone: TimezoneSchema,
  repeat: RepeatSchema.nullable(),
  /** The last day on which it can begin. */
  repeatUntil: DateSchema.nullable(),
  /** The days on which it would begin, and does not. */
  skipped: z.array(DateSchema),
  /** How long before the start the user is told. Below zero, for a whole day: after its midnight. */
  noticeMinutes: z.number().int().nullable(),
  createdAt: TimestampSchema,
});
export type Appointment = z.infer<typeof AppointmentSchema>;

const appointmentFields = {
  title: z.string().trim().min(1).max(200),
  notes: z.string().trim().max(4_000),
  location: z.string().trim().max(300),
  startsAt: TimestampSchema,
  endsAt: TimestampSchema,
  allDay: z.boolean(),
  repeat: RepeatSchema.nullable(),
  repeatUntil: DateSchema.nullable(),
  noticeMinutes: z
    .number()
    .int()
    .min(1 - DAY_MINUTES)
    .max(MAX_NOTICE_MINUTES)
    .nullable(),
};

export const CreateAppointmentRequestSchema = z.object({
  ...appointmentFields,
  notes: appointmentFields.notes.default(''),
  location: appointmentFields.location.default(''),
  allDay: appointmentFields.allDay.default(false),
  repeat: appointmentFields.repeat.default(null),
  repeatUntil: appointmentFields.repeatUntil.default(null),
  noticeMinutes: appointmentFields.noticeMinutes.default(null),
});
export type CreateAppointmentRequest = z.input<typeof CreateAppointmentRequestSchema>;

export const UpdateAppointmentRequestSchema = z.object(appointmentFields).partial();
export type UpdateAppointmentRequest = z.infer<typeof UpdateAppointmentRequestSchema>;

/** The day on which one of the times of an appointment that repeats begins. */
export const OccurrenceQuerySchema = z.object({ day: DateSchema.optional() });
export const UpdateOccurrenceQuerySchema = OccurrenceQuerySchema.extend({
  /**
   * What changes, when a day is given: that time alone, which leaves the others and becomes an
   * appointment of its own, or all of them. The new hours are those of that day in both cases.
   */
  scope: z.enum(['one', 'all']).default('one'),
});

// --- Agenda ----------------------------------------------------------------------

export const MAX_AGENDA_DAYS = 31;

export const AgendaItemSchema = z.object({
  kind: z.enum(['appointment', 'reminder', 'automation', 'todo', 'google']),
  /** Of the appointment, the automation, the to-do or the event of the linked calendar. */
  id: z.string(),
  /** On which it begins, on its own clock: it tells the times of what repeats from each other. */
  day: DateSchema,
  title: z.string(),
  notes: z.string(),
  location: z.string(),
  startsAt: TimestampSchema,
  /** Null for what has no length, such as a reminder. */
  endsAt: TimestampSchema.nullable(),
  allDay: z.boolean(),
  repeats: z.boolean(),
  /** It happens again and again on that day: only the first time is listed. */
  often: z.boolean(),
  /** For the to-dos. */
  priority: TodoPrioritySchema.nullable(),
  /** Its page, when it does not belong to JARVIS. */
  link: z.string().nullable(),
  /** Something else takes place meanwhile. */
  overlaps: z.boolean(),
});
export type AgendaItem = z.infer<typeof AgendaItemSchema>;

export const AgendaDaySchema = z.object({
  date: DateSchema,
  /** Whole days first, then in order of time. */
  items: z.array(AgendaItemSchema),
});
export type AgendaDay = z.infer<typeof AgendaDaySchema>;

/** What the user has to do and where they have to be, day by day in their own time zone. */
export const AgendaSchema = z.object({
  days: z.array(AgendaDaySchema),
  /** Open to-dos that were due before today, the oldest first. */
  late: z.array(TodoSchema),
  /** Linked calendars that could not be read: their events are missing. */
  missing: z.array(z.enum(['google'])),
});
export type Agenda = z.infer<typeof AgendaSchema>;

/** The day in a few words, written without artificial intelligence. */
export const BriefingSchema = z.object({
  date: DateSchema,
  title: z.string(),
  /** For a notification. */
  short: z.string(),
  /** To be read aloud. */
  text: z.string(),
});
export type Briefing = z.infer<typeof BriefingSchema>;

// --- Notes --------------------------------------------------------------------------

export const NOTE_MAX_LENGTH = 20_000;

/** Free text, written or dictated. Its first line is its title. */
export const NoteSchema = z.object({
  id: IdSchema,
  text: z.string(),
  projectId: IdSchema.nullable(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type Note = z.infer<typeof NoteSchema>;

const NOTE_TITLE_LENGTH = 120;

export function noteTitle(text: string): string {
  const [line = ''] = text.trimStart().split('\n', 1);
  const title = line.replace(/^[#>*\-\s]+/, '').trim() || line.trim();
  return title.length > NOTE_TITLE_LENGTH ? `${title.slice(0, NOTE_TITLE_LENGTH - 1)}…` : title;
}

export const CreateNoteRequestSchema = z.object({
  text: z.string().trim().min(1).max(NOTE_MAX_LENGTH),
  projectId: IdSchema.nullable().default(null),
});
export type CreateNoteRequest = z.input<typeof CreateNoteRequestSchema>;

export const UpdateNoteRequestSchema = z
  .object({
    text: z.string().trim().min(1).max(NOTE_MAX_LENGTH),
    projectId: IdSchema.nullable(),
  })
  .partial();
export type UpdateNoteRequest = z.infer<typeof UpdateNoteRequestSchema>;
