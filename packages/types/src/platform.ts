import { z } from 'zod';
import { ConversationSchema, IntentSchema, MessageSchema, RunStatusSchema } from './chat';
import { IdSchema, TimestampSchema } from './common';
import { ComputerTaskSchema } from './computer';
import { ApprovalSchema, PermissionGrantSchema, ScopeSchema } from './permissions';
import { VoiceNameSchema } from './settings';
import { SiriCommandSchema } from './siri';
import {
  AutomationSchema,
  FinanceSummarySchema,
  GoalSchema,
  ProjectSchema,
  TodoSchema,
} from './work';
import { MemorySchema } from './memory';

// --- Agents ------------------------------------------------------------------

export const AgentInfoSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  icon: z.string(),
  builtin: z.boolean(),
  tools: z.array(z.string()),
  instructions: z.string().nullable(),
});
export type AgentInfo = z.infer<typeof AgentInfoSchema>;

export const SaveCustomAgentRequestSchema = z.object({
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().min(5).max(300),
  instructions: z.string().trim().min(10).max(6_000),
  tools: z.array(z.string().max(64)).max(40),
});
export type SaveCustomAgentRequest = z.infer<typeof SaveCustomAgentRequestSchema>;

// --- Integrations --------------------------------------------------------------

export const IntegrationProviderSchema = z.enum([
  'google',
  'home_assistant',
  'http_api',
  'device',
  /** Linked from the computer itself: see `computer.ts`. */
  'computer',
]);
export type IntegrationProvider = z.infer<typeof IntegrationProviderSchema>;

export const IntegrationInfoSchema = z.object({
  provider: IntegrationProviderSchema,
  name: z.string(),
  description: z.string(),
  authType: z.enum(['oauth', 'token', 'device', 'code']),
  /** `not_configured`: the server operator has not set the credentials this provider needs. */
  status: z.enum(['not_configured', 'disconnected', 'connected', 'error']),
  accountLabel: z.string().nullable(),
  lastError: z.string().nullable(),
  connectedAt: TimestampSchema.nullable(),
  permissions: z.array(PermissionGrantSchema),
});
export type IntegrationInfo = z.infer<typeof IntegrationInfoSchema>;

const HttpsOrLanUrlSchema = z.url({ protocol: /^https?$/ }).max(300);

export const ConnectHomeAssistantRequestSchema = z.object({
  baseUrl: HttpsOrLanUrlSchema,
  accessToken: z.string().trim().min(10).max(2_000),
});

export const ConnectHttpApiRequestSchema = z.object({
  label: z.string().trim().min(1).max(60),
  baseUrl: z.url({ protocol: /^https$/ }).max(300),
  headerName: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{1,64}$/)
    .default('Authorization'),
  headerValue: z.string().trim().min(1).max(4_000),
  description: z.string().trim().max(1_000).default(''),
});
export type ConnectHttpApiRequest = z.input<typeof ConnectHttpApiRequestSchema>;

export const StartOAuthRequestSchema = z.object({
  scopes: z.array(ScopeSchema).min(1),
  /** Where the browser goes at the end: the app's own scheme or an allowed web origin. */
  returnUrl: z.string().min(1).max(300),
});
export type StartOAuthRequest = z.infer<typeof StartOAuthRequestSchema>;
export const StartOAuthResponseSchema = z.object({ authorizeUrl: z.string() });

/** Sent by the signed-in app, so that nobody can link an account to somebody else's profile. */
export const CompleteOAuthRequestSchema = z.object({
  state: z.string().min(20).max(200),
  code: z.string().min(1).max(2_000),
});

export const ConnectDeviceRequestSchema = z.object({
  /** Only what the operating system has already allowed. */
  scopes: z.array(ScopeSchema).min(1),
});

// --- Documents -------------------------------------------------------------------

/** The largest file that can be uploaded. */
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

export const DocumentSchema = z.object({
  id: IdSchema,
  name: z.string(),
  mimeType: z.string(),
  size: z.number().int(),
  status: z.enum(['processing', 'ready', 'failed']),
  error: z.string().nullable(),
  chunkCount: z.number().int(),
  projectId: IdSchema.nullable(),
  createdAt: TimestampSchema,
});
export type Document = z.infer<typeof DocumentSchema>;

export const DocumentSearchResultSchema = z.object({
  documentId: IdSchema,
  documentName: z.string(),
  position: z.number().int(),
  snippet: z.string(),
  score: z.number(),
});
export type DocumentSearchResult = z.infer<typeof DocumentSearchResultSchema>;

// --- Voice ---------------------------------------------------------------------------

export const CreateVoiceSessionRequestSchema = z.object({
  conversationId: IdSchema.nullable().default(null),
  voice: VoiceNameSchema.optional(),
});
export type CreateVoiceSessionRequest = z.input<typeof CreateVoiceSessionRequestSchema>;

export const VoiceSessionSchema = z.object({
  id: IdSchema,
  conversationId: IdSchema,
  /** Opens this call, once and within a minute. Credentials of the provider stay on the server. */
  token: z.string(),
  tokenExpiresAt: TimestampSchema,
  maxDurationSeconds: z.number().int(),
});
export type VoiceSession = z.infer<typeof VoiceSessionSchema>;

/** The two halves of a WebRTC connection, in the SDP format. */
export const ConnectVoiceRequestSchema = z.object({
  token: z.string().min(1).max(200),
  offer: z
    .string()
    .max(100_000)
    .regex(/^v=0\r?\n/),
});
export const ConnectVoiceResponseSchema = z.object({ answer: z.string() });

export const VoiceToolCallRequestSchema = z.object({
  callId: z.string().min(1).max(200),
  name: z.string().min(1).max(64),
  arguments: z.string().max(50_000),
});
export type VoiceToolCallRequest = z.infer<typeof VoiceToolCallRequestSchema>;

export const VoiceToolCallResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('completed'), output: z.string() }),
  z.object({
    status: z.literal('awaiting_approval'),
    output: z.string(),
    approval: ApprovalSchema,
  }),
]);
export type VoiceToolCallResponse = z.infer<typeof VoiceToolCallResponseSchema>;

export const VoiceTranscriptRequestSchema = z.object({
  /** Provider item id, used to ignore a transcript that is sent twice. */
  itemId: z.string().min(1).max(200),
  role: z.enum(['user', 'assistant']),
  text: z.string().trim().min(1).max(16_000),
});
export type VoiceTranscriptRequest = z.infer<typeof VoiceTranscriptRequestSchema>;

export const VoiceHeartbeatResponseSchema = z.object({ remainingSeconds: z.number().int() });

export const TranscriptionResponseSchema = z.object({ text: z.string() });
export const SpeakRequestSchema = z.object({
  text: z.string().trim().min(1).max(4_000),
  voice: VoiceNameSchema.optional(),
});

/** What JARVIS can have in itself: a voice to read aloud, and ears to understand who speaks. */
export const OwnModelNameSchema = z.enum(['voice', 'ears']);
export type OwnModelName = z.infer<typeof OwnModelNameSchema>;
/** It has to be fetched once. */
export const OwnModelSchema = z.object({
  state: z.enum(['absent', 'arriving', 'ready']),
  /** How many bytes have arrived, and how many there are. When they are all here it gets ready. */
  received: z.number().int().nonnegative(),
  size: z.number().int().positive(),
  /** Why it is not here, when it should be, or what went wrong the last time that it worked. */
  problem: z.string().nullable(),
});
export type OwnModel = z.infer<typeof OwnModelSchema>;

// --- Notifications and device bridge ----------------------------------------------------

export const RegisterPushDeviceRequestSchema = z.object({
  provider: z.enum(['apns', 'fcm', 'web']),
  /** Of a browser, its `PushSubscription` written as JSON. */
  token: z.string().trim().min(10).max(4_096),
  /** APNs tokens are valid only for the environment the app was signed for. */
  environment: z.enum(['development', 'production']).default('production'),
});
export type RegisterPushDeviceRequest = z.input<typeof RegisterPushDeviceRequestSchema>;

export const NotificationKindSchema = z.enum([
  'approval',
  'goal',
  'reminder',
  'device_command',
  'computer',
  'security',
  /** To a question asked through Siri, when it came too late to be said. */
  'answer',
]);
export type NotificationKind = z.infer<typeof NotificationKindSchema>;

export const NotificationSchema = z.object({
  id: IdSchema,
  kind: NotificationKindSchema,
  title: z.string(),
  body: z.string(),
  data: z.record(z.string(), z.string()),
  readAt: TimestampSchema.nullable(),
  createdAt: TimestampSchema,
});
export type Notification = z.infer<typeof NotificationSchema>;

export const DeviceCommandKindSchema = z.enum([
  'calendar.list_events',
  'calendar.create_event',
  'contacts.search',
]);
export type DeviceCommandKind = z.infer<typeof DeviceCommandKindSchema>;

const DeviceEventSchema = z.object({
  title: z.string(),
  start: TimestampSchema,
  end: TimestampSchema,
  allDay: z.boolean(),
  location: z.string(),
  calendar: z.string(),
});

/** Arguments and results of each command: the contract between the server and the app. */
export const DEVICE_COMMANDS = {
  'calendar.list_events': {
    args: z.object({ from: TimestampSchema, to: TimestampSchema }),
    result: z.object({ events: z.array(DeviceEventSchema).max(200) }),
  },
  'calendar.create_event': {
    args: z.object({
      title: z.string(),
      start: TimestampSchema,
      end: TimestampSchema,
      allDay: z.boolean(),
      location: z.string(),
      notes: z.string(),
    }),
    result: z.object({ calendar: z.string() }),
  },
  'contacts.search': {
    args: z.object({ query: z.string() }),
    result: z.object({
      contacts: z
        .array(
          z.object({
            name: z.string(),
            phones: z.array(z.string()).max(20),
            emails: z.array(z.string()).max(20),
          }),
        )
        .max(50),
    }),
  },
} as const;
export type DeviceCommandArgs<K extends DeviceCommandKind> = z.infer<
  (typeof DEVICE_COMMANDS)[K]['args']
>;
export type DeviceCommandResult<K extends DeviceCommandKind> = z.infer<
  (typeof DEVICE_COMMANDS)[K]['result']
>;

/** Work only the phone can do. It runs while the app is open, as iOS and Android require. */
export const DeviceCommandSchema = z.object({
  id: IdSchema,
  kind: DeviceCommandKindSchema,
  args: z.record(z.string(), z.unknown()),
  expiresAt: TimestampSchema,
});
export type DeviceCommand = z.infer<typeof DeviceCommandSchema>;

export const DeviceCommandResultRequestSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('completed'), result: z.unknown() }),
  z.object({ status: z.literal('failed'), error: z.string().max(500) }),
]);
export type DeviceCommandResultRequest = z.infer<typeof DeviceCommandResultRequestSchema>;

// --- Audit and usage ----------------------------------------------------------------------

export const AuditEntrySchema = z.object({
  id: z.string(),
  actor: z.enum(['user', 'agent', 'system']),
  action: z.string(),
  target: z.string().nullable(),
  outcome: z.enum(['success', 'denied', 'failure']),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: TimestampSchema,
});
export type AuditEntry = z.infer<typeof AuditEntrySchema>;

export const UsageSchema = z.object({
  day: z.string(),
  tokens: z.object({ used: z.number().int(), limit: z.number().int() }),
  voiceSeconds: z.object({ used: z.number().int(), limit: z.number().int() }),
});
export type Usage = z.infer<typeof UsageSchema>;

// --- Security --------------------------------------------------------------------------------

/** What protects the account and what JARVIS may do, counted: each part has a page of its own. */
export const SecurityOverviewSchema = z.object({
  lockedAt: TimestampSchema.nullable(),
  secondFactor: z.object({
    /** Null when it is off. */
    enabledAt: TimestampSchema.nullable(),
    /** Those not used yet. */
    recoveryCodes: z.number().int(),
  }),
  /** The last time that somebody knew the password but not the code, since it is the present one. */
  passwordKnown: z.object({ at: TimestampSchema, device: z.string() }).nullable(),
  /** Passwords and codes that were wrong in the last week. */
  failedSignIns: z.number().int(),
  tools: z.object({
    total: z.number().int(),
    /** Those that JARVIS may never use. */
    off: z.number().int(),
    /** Those that never ask. */
    always: z.number().int(),
  }),
  /** The names of the connected services, without the computers. */
  services: z.array(z.string()),
  computers: z.number().int(),
  /** The shortcut with which Siri asks, when there is one. */
  siri: SiriCommandSchema.pick({ lastUsedAt: true }).nullable().default(null),
});
export type SecurityOverview = z.infer<typeof SecurityOverviewSchema>;

export const LockResultSchema = z.object({
  lockedAt: TimestampSchema,
  /** How many things were going on. */
  stopped: z.number().int(),
});

// --- Activities ------------------------------------------------------------------------------

/** Something that JARVIS is doing or has done, whichever part of it does the work. */
export const ActivitySchema = z.object({
  /** With this an answer, a goal or a task of a computer can be opened and stopped. */
  id: IdSchema,
  /** An answer in a chat, a goal, work on a computer, or one action of a tool. */
  kind: z.enum(['answer', 'goal', 'computer', 'action']),
  title: z.string(),
  /** What is being done at this moment. */
  detail: z.string().nullable(),
  /** How JARVIS has understood what an answer is for, once it has begun to do something. */
  intent: IntentSchema.nullable(),
  agentId: z.string().nullable(),
  status: z.enum(['working', 'waiting', 'done', 'partial', 'failed', 'denied', 'stopped']),
  progress: z.number().min(0).max(1).nullable(),
  conversationId: IdSchema.nullable(),
  goalId: IdSchema.nullable(),
  startedAt: TimestampSchema,
  finishedAt: TimestampSchema.nullable(),
});
export type Activity = z.infer<typeof ActivitySchema>;

// --- Dashboard and live events ---------------------------------------------------------------

export const DashboardSchema = z.object({
  /** Since when JARVIS may only answer and read. Null when he may act. */
  lockedAt: TimestampSchema.nullable(),
  approvals: z.array(ApprovalSchema),
  /** What is going on now. */
  activities: z.array(ActivitySchema),
  /** The last things done. */
  history: z.array(ActivitySchema),
  projects: z.array(ProjectSchema),
  reminders: z.array(AutomationSchema),
  todos: z.array(TodoSchema),
  conversations: z.array(ConversationSchema),
  memories: z.array(MemorySchema),
  memoryCount: z.number().int(),
  /** The tools that JARVIS may use, without those that the user has turned off. */
  toolCount: z.number().int(),
  agentCount: z.number().int(),
  finance: FinanceSummarySchema.nullable(),
  usage: UsageSchema,
  unreadNotifications: z.number().int(),
});
export type Dashboard = z.infer<typeof DashboardSchema>;

/** Events of the per-user channel, delivered over Server-Sent Events. */
export const UserEventSchema = z.discriminatedUnion('type', [
  /** From here on nothing is missed. What was read before may already be out of date. */
  z.object({ type: z.literal('connected') }),
  z.object({ type: z.literal('approval.created'), approval: ApprovalSchema }),
  z.object({
    type: z.literal('approval.resolved'),
    approval: ApprovalSchema,
    /** Tool output for a voice session, which has no server-side run to resume. */
    voiceOutput: z.string().nullable(),
  }),
  z.object({
    type: z.literal('run.updated'),
    runId: IdSchema,
    /** Only for the answers of a chat. */
    conversationId: IdSchema.nullable(),
    status: RunStatusSchema,
  }),
  z.object({ type: z.literal('goal.updated'), goal: GoalSchema }),
  /** JARVIS has been locked, or unlocked, from here or from another device. */
  z.object({ type: z.literal('lock.changed'), lockedAt: TimestampSchema.nullable() }),
  /** Written outside a run the app can follow, such as the result of a goal. */
  z.object({ type: z.literal('message.created'), message: MessageSchema }),
  /** JARVIS has given it a title, or has learnt something from it. */
  z.object({ type: z.literal('conversation.updated'), conversationId: IdSchema }),
  z.object({ type: z.literal('notification.created'), notification: NotificationSchema }),
  z.object({ type: z.literal('device.command'), command: DeviceCommandSchema }),
  /** A computer was linked, went away or came back. */
  z.object({ type: z.literal('computer.updated') }),
  /** The shortcut of Siri was made, tried or taken away. */
  z.object({ type: z.literal('siri.updated') }),
  /** The natural voice has arrived, has been removed, or could not arrive. */
  z.object({ type: z.literal('voice.changed'), model: OwnModelNameSchema }),
  z.object({ type: z.literal('computer.task'), task: ComputerTaskSchema }),
  z.object({ type: z.literal('document.updated'), document: DocumentSchema }),
]);
export type UserEvent = z.infer<typeof UserEventSchema>;

export const ServerCapabilitiesSchema = z.object({
  version: z.string(),
  /** Who answers. `demo` stands for examples written in advance. */
  ai: z.enum(['openai', 'claude', 'demo']),
  /**
   * The server runs inside the page of the app: one person, no other device, and no way to reach
   * other services or to work while the page is closed.
   */
  standalone: z.boolean().default(false),
  voiceRealtime: z.boolean(),
  /** Whether it understands recordings and reads aloud with the voices of OpenAI. */
  speech: z.boolean(),
  /** Whether the natural voice can read aloud. Null where it is not offered. */
  naturalVoice: z.enum(['absent', 'ready']).nullable().default(null),
  /** Whether it understands recordings by itself. They have to be WAV files. Null where it is not offered. */
  ears: z.enum(['absent', 'ready']).nullable().default(null),
  webSearch: z.boolean(),
  /** Whether a shortcut of the iPhone can ask it something. */
  siri: z.boolean().default(false),
  /** Whether who answers can look at photos. */
  images: z.boolean().default(false),
  /** False when the server accepts no more accounts. */
  signUp: z.boolean(),
  passwordReset: z.boolean(),
  /** Pages and address of whoever runs the server, when they have set them. */
  privacyUrl: z.string().nullable(),
  termsUrl: z.string().nullable(),
  supportEmail: z.string().nullable(),
  /**
   * Whether it can reach the phones through Apple and Google while the app is closed, and the key
   * with which it writes to the browsers, null when it cannot.
   */
  push: z.object({ ios: z.boolean(), android: z.boolean(), web: z.string().nullable() }),
  integrations: z.array(IntegrationProviderSchema),
});
export type ServerCapabilities = z.infer<typeof ServerCapabilitiesSchema>;
