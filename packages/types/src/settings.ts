import { z } from 'zod';

/**
 * - `manual`: every action that is not a plain read of the user's own data asks first,
 *   and goals wait for the plan to be approved.
 * - `assisted`: reads and internal writes run on their own, external effects ask first.
 * - `autonomous`: authorised external effects run on their own, sensitive ones still ask.
 */
export const AutonomyModeSchema = z.enum(['manual', 'assisted', 'autonomous']);
export type AutonomyMode = z.infer<typeof AutonomyModeSchema>;

/** The voices of OpenAI, for the calls and to read aloud. */
export const OPENAI_VOICES = [
  'marin',
  'cedar',
  'alloy',
  'ash',
  'ballad',
  'coral',
  'echo',
  'sage',
  'shimmer',
  'verse',
] as const;
/** The voice of JARVIS, with a touch of the machine and without. */
export const OWN_VOICES = ['jarvis', 'jarvis_plain'] as const;
/** The others that he has in himself, five of a man and five of a woman. */
export const OTHER_VOICES = ['m1', 'm2', 'm3', 'm4', 'm5', 'f1', 'f2', 'f3', 'f4', 'f5'] as const;
/** They need no service, and only read aloud. */
export const NATURAL_VOICES = [...OWN_VOICES, ...OTHER_VOICES] as const;
export type OpenAiVoiceName = (typeof OPENAI_VOICES)[number];
export type NaturalVoiceName = (typeof NATURAL_VOICES)[number];

/** `device` is the voice of the phone, or of the browser. */
export const VoiceNameSchema = z.enum([...OPENAI_VOICES, ...NATURAL_VOICES, 'device']);
export type VoiceName = z.infer<typeof VoiceNameSchema>;

/** How JARVIS talks to the user, in writing and aloud. */
export const PersonalitySchema = z.object({
  style: z.enum(['professional', 'friendly', 'essential']),
  /** Italian has a polite form of address: "Lei" instead of "tu". */
  formal: z.boolean(),
  /** What JARVIS calls the user, such as "signore". Empty for their name. */
  address: z.string().trim().max(40),
});
export type Personality = z.infer<typeof PersonalitySchema>;

export const DashboardWidgetIdSchema = z.enum([
  'approvals',
  'agenda',
  'suggestions',
  /** What is going on, goals included. */
  'goals',
  'history',
  'reminders',
  'todos',
  'projects',
  'conversations',
  'memory',
  'finance',
  'usage',
]);
export type DashboardWidgetId = z.infer<typeof DashboardWidgetIdSchema>;

export const DashboardLayoutSchema = z
  .array(z.object({ id: DashboardWidgetIdSchema, visible: z.boolean() }))
  .max(DashboardWidgetIdSchema.options.length)
  .refine((items) => new Set(items.map((item) => item.id)).size === items.length, {
    error: 'Widget duplicati',
  });
export type DashboardLayout = z.infer<typeof DashboardLayoutSchema>;

const ClockTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const VoiceSettingsSchema = z.object({
  voice: VoiceNameSchema,
  speakReplies: z.boolean(),
  /**
   * JARVIS also says what he has to tell without having been asked, such as a reminder, to who has the
   * app in front of them. Only where he reads his answers too. An older server does not know of it.
   */
  speakNotices: z.boolean().default(true),
  speed: z.number().min(0.5).max(1.5),
});

export const NotificationSettingsSchema = z.object({
  approvals: z.boolean(),
  goals: z.boolean(),
  reminders: z.boolean(),
  security: z.boolean(),
  quietHours: z.object({
    enabled: z.boolean(),
    start: ClockTimeSchema,
    end: ClockTimeSchema,
  }),
});
export type NotificationSettings = z.infer<typeof NotificationSettingsSchema>;

/** After how many days a device that is not used has to sign in again. */
export const SESSION_DAYS = [7, 30, 60] as const;
export const SessionDaysSchema = z.literal(SESSION_DAYS);
export type SessionDays = z.infer<typeof SessionDaysSchema>;

export const UserSettingsSchema = z.object({
  autonomyMode: AutonomyModeSchema,
  memoryEnabled: z.boolean(),
  biometricApprovals: z.boolean(),
  sessionDays: SessionDaysSchema,
  voice: VoiceSettingsSchema,
  personality: PersonalitySchema,
  notifications: NotificationSettingsSchema,
  dashboard: DashboardLayoutSchema,
});
export type UserSettings = z.infer<typeof UserSettingsSchema>;

export const DEFAULT_SETTINGS: UserSettings = {
  autonomyMode: 'assisted',
  memoryEnabled: true,
  biometricApprovals: false,
  sessionDays: 60,
  voice: { voice: 'jarvis', speakReplies: true, speakNotices: true, speed: 1 },
  // Like the butler of the films, until somebody says that they would rather be called otherwise.
  personality: { style: 'professional', formal: true, address: 'signore' },
  notifications: {
    approvals: true,
    goals: true,
    reminders: true,
    security: true,
    quietHours: { enabled: false, start: '22:00', end: '07:00' },
  },
  dashboard: [
    { id: 'approvals', visible: true },
    { id: 'agenda', visible: true },
    { id: 'suggestions', visible: true },
    { id: 'goals', visible: true },
    // The agenda already shows those of the day.
    { id: 'reminders', visible: false },
    { id: 'todos', visible: true },
    { id: 'projects', visible: true },
    { id: 'history', visible: true },
    { id: 'conversations', visible: true },
    { id: 'memory', visible: true },
    { id: 'finance', visible: false },
    { id: 'usage', visible: false },
  ],
};

export const UpdateSettingsRequestSchema = UserSettingsSchema.extend({
  // An older app does not know of it: what the user has chosen elsewhere must not change.
  voice: VoiceSettingsSchema.extend({ speakNotices: z.boolean().optional() }),
}).partial();
export type UpdateSettingsRequest = z.infer<typeof UpdateSettingsRequestSchema>;
