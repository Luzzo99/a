import { z } from 'zod';
import { RunStatusSchema } from './chat';
import { IdSchema, TimestampSchema } from './common';
import { ApprovalSchema, PermissionGrantSchema } from './permissions';
import { VoiceNameSchema } from './settings';
import { GoalSchema, TodoSchema, AutomationSchema, FinanceSummarySchema } from './work';
import { ConversationSchema } from './chat';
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

export const IntegrationProviderSchema = z.enum(['google', 'home_assistant', 'http_api', 'device']);
export type IntegrationProvider = z.infer<typeof IntegrationProviderSchema>;

export const IntegrationInfoSchema = z.object({
  provider: IntegrationProviderSchema,
  name: z.string(),
  description: z.string(),
  authType: z.enum(['oauth', 'token', 'device']),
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

export const OAuthStartResponseSchema = z.object({ authorizeUrl: z.string() });

// --- Documents -------------------------------------------------------------------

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
  /** Short-lived credential for the realtime provider. The server key never leaves the backend. */
  clientSecret: z.string(),
  clientSecretExpiresAt: TimestampSchema,
  callsUrl: z.string(),
  model: z.string(),
  maxDurationSeconds: z.number().int(),
});
export type VoiceSession = z.infer<typeof VoiceSessionSchema>;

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

export const EndVoiceSessionRequestSchema = z.object({
  seconds: z.number().int().min(0).max(7_200),
});

export const TranscriptionResponseSchema = z.object({ text: z.string() });
export const SpeakRequestSchema = z.object({
  text: z.string().trim().min(1).max(4_000),
  voice: VoiceNameSchema.optional(),
});

// --- Notifications and device bridge ----------------------------------------------------

export const RegisterPushDeviceRequestSchema = z.object({
  provider: z.enum(['apns', 'fcm']),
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
  'security',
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

// --- Dashboard and live events ---------------------------------------------------------------

export const DashboardSchema = z.object({
  approvals: z.array(ApprovalSchema),
  goals: z.array(GoalSchema),
  reminders: z.array(AutomationSchema),
  todos: z.array(TodoSchema),
  conversations: z.array(ConversationSchema),
  memories: z.array(MemorySchema),
  memoryCount: z.number().int(),
  finance: FinanceSummarySchema.nullable(),
  usage: UsageSchema,
  unreadNotifications: z.number().int(),
});
export type Dashboard = z.infer<typeof DashboardSchema>;

/** Events of the per-user channel, delivered over Server-Sent Events. */
export const UserEventSchema = z.discriminatedUnion('type', [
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
    conversationId: IdSchema.nullable(),
    status: RunStatusSchema,
  }),
  z.object({ type: z.literal('goal.updated'), goal: GoalSchema }),
  z.object({ type: z.literal('notification.created'), notification: NotificationSchema }),
  z.object({ type: z.literal('device.command'), command: DeviceCommandSchema }),
  z.object({ type: z.literal('document.updated'), document: DocumentSchema }),
]);
export type UserEvent = z.infer<typeof UserEventSchema>;

export const ServerCapabilitiesSchema = z.object({
  version: z.string(),
  ai: z.enum(['openai', 'demo']),
  voiceRealtime: z.boolean(),
  speech: z.boolean(),
  webSearch: z.boolean(),
  integrations: z.array(IntegrationProviderSchema),
});
export type ServerCapabilities = z.infer<typeof ServerCapabilitiesSchema>;
