import { z } from 'zod';
import {
  AgendaSchema,
  AppointmentSchema,
  BriefingSchema,
  CreateAppointmentRequestSchema,
  CreateNoteRequestSchema,
  MAX_AGENDA_DAYS,
  NoteSchema,
  OccurrenceQuerySchema,
  UpdateAppointmentRequestSchema,
  UpdateNoteRequestSchema,
  UpdateOccurrenceQuerySchema,
} from './agenda';
import {
  AuthResponseSchema,
  ChangePasswordRequestSchema,
  ConfirmBothRequestSchema,
  ConfirmCodeRequestSchema,
  ConfirmPasswordRequestSchema,
  DeleteAccountRequestSchema,
  ForgotPasswordRequestSchema,
  LoginRequestSchema,
  RecoveryCodesSchema,
  RefreshRequestSchema,
  RegisterRequestSchema,
  ResetPasswordRequestSchema,
  SecondFactorSetupSchema,
  SessionSchema,
  SetAiConsentRequestSchema,
  UpdateProfileRequestSchema,
  UserSchema,
} from './auth';
import {
  AnswerReferenceSchema,
  ConversationSchema,
  CreateConversationRequestSchema,
  ImageAttachmentSchema,
  MessageSchema,
  MessageSearchResultSchema,
  ReportRequestSchema,
  RunEventSchema,
  RunStatusSchema,
  SendMessageRequestSchema,
  UpdateConversationRequestSchema,
} from './chat';
import { DateSchema, IdSchema, PageQuerySchema, pageOf } from './common';
import {
  ComputerCodeSchema,
  ComputerCommandSchema,
  ComputerNameSchema,
  ComputerProfileSchema,
  ComputerReplySchema,
  ComputerSchema,
  ComputerTaskEventSchema,
  ComputerTaskSchema,
  FollowCommandsRequestSchema,
  LinkComputerRequestSchema,
  LinkComputerResponseSchema,
  TaskReportAnswerSchema,
  TaskReportSchema,
} from './computer';
import {
  CreateMemoryRequestSchema,
  MemoryKindSchema,
  MemorySchema,
  MemorySearchResultSchema,
  UpdateMemoryRequestSchema,
} from './memory';
import {
  ApprovalDecisionRequestSchema,
  ApprovalSchema,
  ApprovalStatusSchema,
  PermissionGrantSchema,
  ScopeSchema,
  SetToolRuleRequestSchema,
  ToolInfoSchema,
} from './permissions';
import {
  ActivitySchema,
  AgentInfoSchema,
  AuditEntrySchema,
  CompleteOAuthRequestSchema,
  ConnectDeviceRequestSchema,
  ConnectHomeAssistantRequestSchema,
  ConnectHttpApiRequestSchema,
  ConnectVoiceRequestSchema,
  ConnectVoiceResponseSchema,
  CreateVoiceSessionRequestSchema,
  DashboardSchema,
  DeviceCommandResultRequestSchema,
  DeviceCommandSchema,
  DocumentSchema,
  DocumentSearchResultSchema,
  IntegrationInfoSchema,
  IntegrationProviderSchema,
  LockResultSchema,
  NotificationSchema,
  OwnModelNameSchema,
  OwnModelSchema,
  RegisterPushDeviceRequestSchema,
  SaveCustomAgentRequestSchema,
  SecurityOverviewSchema,
  ServerCapabilitiesSchema,
  SpeakRequestSchema,
  StartOAuthRequestSchema,
  StartOAuthResponseSchema,
  TranscriptionResponseSchema,
  UsageSchema,
  UserEventSchema,
  VoiceHeartbeatResponseSchema,
  VoiceSessionSchema,
  VoiceToolCallRequestSchema,
  VoiceToolCallResponseSchema,
  VoiceTranscriptRequestSchema,
} from './platform';
import { SearchSchema } from './research';
import { UpdateSettingsRequestSchema, UserSettingsSchema } from './settings';
import { SiriCommandCreatedSchema, SiriStateSchema, UpdateSiriRequestSchema } from './siri';
import { DismissSuggestionRequestSchema, SuggestionSchema } from './suggestions';
import {
  AutomationCreatedSchema,
  AutomationRunSchema,
  AutomationSchema,
  CreateAutomationRequestSchema,
  CreateGoalRequestSchema,
  CreateProjectRequestSchema,
  CreateTodoRequestSchema,
  CreateTransactionRequestSchema,
  FinanceSummarySchema,
  GoalDetailSchema,
  GoalSchema,
  PlanDecisionRequestSchema,
  ProjectSchema,
  TodoSchema,
  TransactionSchema,
  UpcomingReminderSchema,
  UpdateAutomationRequestSchema,
  UpdateProjectRequestSchema,
  UpdateTodoRequestSchema,
} from './work';

/** One operation of the HTTP API. The server and the app are both built from this description. */
export interface Endpoint {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Path with `:name` parameters. */
  path: string;
  /** Works without signing in. */
  public?: boolean;
  /** Only for a linked computer, which shows a token of its own. */
  computer?: boolean;
  params?: z.ZodType;
  query?: z.ZodType;
  body?: z.ZodType;
  /** `multipart/form-data` with a single file. */
  upload?: boolean;
  /** JSON answer. When this, `events` and `binary` are missing the answer is 204. */
  response?: z.ZodType;
  /** The answer is a stream of Server-Sent Events. */
  events?: z.ZodType;
  /** The answer is a file. */
  binary?: boolean;
}

type Part<
  E extends Endpoint,
  K extends 'params' | 'query' | 'body' | 'response' | 'events',
> = E[K] extends z.ZodType ? E[K] : never;

/** What the caller passes and what the server receives after validation. */
export type EndpointInput<E extends Endpoint, K extends 'params' | 'query' | 'body'> = [
  Part<E, K>,
] extends [never]
  ? undefined
  : z.input<Part<E, K>>;
export type EndpointOutput<E extends Endpoint, K extends 'params' | 'query' | 'body'> = [
  Part<E, K>,
] extends [never]
  ? undefined
  : z.output<Part<E, K>>;
export type EndpointResponse<E extends Endpoint> = [Part<E, 'response'>] extends [never]
  ? undefined
  : z.output<Part<E, 'response'>>;
export type EndpointEvent<E extends Endpoint> = [Part<E, 'events'>] extends [never]
  ? never
  : z.output<Part<E, 'events'>>;

const endpoint = <const E extends Endpoint>(definition: E): E => definition;

const ById = z.object({ id: IdSchema });
const ByModel = z.object({ model: OwnModelNameSchema });
const itemsOf = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item) });
/** Booleans travel as text in a query string. */
const QueryBoolean = z.union([z.boolean(), z.stringbool()]);
/** Without `live` the answer is how things are now, and does not wait for what happens next. */
const LiveQuery = z.object({ live: QueryBoolean.default(true) });
/** The name the user knows, when the one inside the form is not the original. */
const FileNameQuery = z.object({ name: z.string().trim().min(1).max(255).optional() });
const SearchQuery = z.object({
  q: z.string().trim().min(1).max(300),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const ActiveRunSchema = z.object({
  run: z.object({ id: IdSchema, status: RunStatusSchema }).nullable(),
});
export const DocumentContentSchema = z.object({
  document: DocumentSchema,
  text: z.string(),
  /** Where the next part starts. Null at the end of the document. */
  nextOffset: z.number().int().nullable(),
});
/** Deleting everything asks for the word to be typed. */
export const DeleteAllRequestSchema = z.object({ confirm: z.literal('ELIMINA') });

export const API = {
  // Access ----------------------------------------------------------------------------------------
  register: endpoint({
    method: 'POST',
    path: '/v1/auth/register',
    public: true,
    body: RegisterRequestSchema,
    response: AuthResponseSchema,
  }),
  login: endpoint({
    method: 'POST',
    path: '/v1/auth/login',
    public: true,
    body: LoginRequestSchema,
    response: AuthResponseSchema,
  }),
  refresh: endpoint({
    method: 'POST',
    path: '/v1/auth/refresh',
    public: true,
    body: RefreshRequestSchema,
    response: AuthResponseSchema,
  }),
  forgotPassword: endpoint({
    method: 'POST',
    path: '/v1/auth/forgot-password',
    public: true,
    body: ForgotPasswordRequestSchema,
  }),
  resetPassword: endpoint({
    method: 'POST',
    path: '/v1/auth/reset-password',
    public: true,
    body: ResetPasswordRequestSchema,
  }),
  logout: endpoint({ method: 'POST', path: '/v1/auth/logout' }),
  changePassword: endpoint({
    method: 'POST',
    path: '/v1/auth/change-password',
    body: ChangePasswordRequestSchema,
  }),
  listSessions: endpoint({
    method: 'GET',
    path: '/v1/sessions',
    response: itemsOf(SessionSchema),
  }),
  revokeSession: endpoint({ method: 'DELETE', path: '/v1/sessions/:id', params: ById }),
  revokeOtherSessions: endpoint({
    method: 'POST',
    path: '/v1/sessions/revoke-others',
    response: z.object({ count: z.number().int() }),
  }),

  // Security ----------------------------------------------------------------------------------------
  getSecurity: endpoint({
    method: 'GET',
    path: '/v1/security',
    response: SecurityOverviewSchema,
  }),
  /** The shortcut with which Siri asks. Its questions do not pass from here: see `siriDoor`. */
  getSiri: endpoint({ method: 'GET', path: '/v1/siri', response: SiriStateSchema }),
  /** A new address. The one of before stops working. */
  createSiri: endpoint({ method: 'POST', path: '/v1/siri', response: SiriCommandCreatedSchema }),
  updateSiri: endpoint({
    method: 'PATCH',
    path: '/v1/siri',
    body: UpdateSiriRequestSchema,
    response: SiriStateSchema,
  }),
  removeSiri: endpoint({ method: 'DELETE', path: '/v1/siri' }),
  /** Stops everything at once. From then on JARVIS answers and reads, and does nothing else. */
  lockJarvis: endpoint({ method: 'POST', path: '/v1/security/lock', response: LockResultSchema }),
  unlockJarvis: endpoint({
    method: 'POST',
    path: '/v1/security/unlock',
    body: ConfirmPasswordRequestSchema,
  }),
  /** A new key for the app that makes the codes. It counts once a first code has been given. */
  beginSecondFactor: endpoint({
    method: 'POST',
    path: '/v1/security/second-factor',
    body: ConfirmPasswordRequestSchema,
    response: SecondFactorSetupSchema,
  }),
  confirmSecondFactor: endpoint({
    method: 'POST',
    path: '/v1/security/second-factor/confirm',
    body: ConfirmCodeRequestSchema,
    response: RecoveryCodesSchema,
  }),
  /** New recovery codes: those of before are good no more. */
  renewRecoveryCodes: endpoint({
    method: 'POST',
    path: '/v1/security/second-factor/recovery-codes',
    body: ConfirmBothRequestSchema,
    response: RecoveryCodesSchema,
  }),
  removeSecondFactor: endpoint({
    method: 'POST',
    path: '/v1/security/second-factor/remove',
    body: ConfirmBothRequestSchema,
  }),

  // Account -----------------------------------------------------------------------------------------
  getMe: endpoint({ method: 'GET', path: '/v1/me', response: UserSchema }),
  updateMe: endpoint({
    method: 'PATCH',
    path: '/v1/me',
    body: UpdateProfileRequestSchema,
    response: UserSchema,
  }),
  setAiConsent: endpoint({
    method: 'PUT',
    path: '/v1/me/ai-consent',
    body: SetAiConsentRequestSchema,
    response: UserSchema,
  }),
  getSettings: endpoint({ method: 'GET', path: '/v1/me/settings', response: UserSettingsSchema }),
  updateSettings: endpoint({
    method: 'PATCH',
    path: '/v1/me/settings',
    body: UpdateSettingsRequestSchema,
    response: UserSettingsSchema,
  }),
  getUsage: endpoint({ method: 'GET', path: '/v1/me/usage', response: UsageSchema }),
  exportData: endpoint({ method: 'GET', path: '/v1/me/export', binary: true }),
  deleteAccount: endpoint({
    method: 'POST',
    path: '/v1/me/delete',
    body: DeleteAccountRequestSchema,
  }),

  // General -------------------------------------------------------------------------------------------
  getCapabilities: endpoint({
    method: 'GET',
    path: '/v1/capabilities',
    public: true,
    response: ServerCapabilitiesSchema,
  }),
  getDashboard: endpoint({ method: 'GET', path: '/v1/dashboard', response: DashboardSchema }),
  /** What JARVIS would put right, resume or try, the most urgent first. */
  listSuggestions: endpoint({
    method: 'GET',
    path: '/v1/suggestions',
    response: itemsOf(SuggestionSchema),
  }),
  /** Not now: it comes back later, if there is still a reason. */
  dismissSuggestion: endpoint({
    method: 'POST',
    path: '/v1/suggestions/dismiss',
    body: DismissSuggestionRequestSchema,
  }),
  watchEvents: endpoint({ method: 'GET', path: '/v1/events', events: UserEventSchema }),
  /** What JARVIS has done, the most recent first. */
  listActivities: endpoint({
    method: 'GET',
    path: '/v1/activities',
    query: PageQuerySchema,
    response: pageOf(ActivitySchema),
  }),
  /** Stops at once answers, goals and work on the computers. */
  stopActivities: endpoint({
    method: 'POST',
    path: '/v1/activities/stop',
    response: z.object({ stopped: z.number().int() }),
  }),
  listAudit: endpoint({
    method: 'GET',
    path: '/v1/audit',
    query: PageQuerySchema.extend({
      /** First part of the action name, for example `auth` or `tool`. */
      area: z
        .string()
        .regex(/^[a-z_]{1,40}$/)
        .optional(),
    }),
    response: pageOf(AuditEntrySchema),
  }),

  // Conversations ---------------------------------------------------------------------------------------
  listConversations: endpoint({
    method: 'GET',
    path: '/v1/conversations',
    query: PageQuerySchema.extend({
      archived: QueryBoolean.default(false),
      projectId: IdSchema.optional(),
    }),
    response: pageOf(ConversationSchema),
  }),
  createConversation: endpoint({
    method: 'POST',
    path: '/v1/conversations',
    body: CreateConversationRequestSchema,
    response: ConversationSchema,
  }),
  getConversation: endpoint({
    method: 'GET',
    path: '/v1/conversations/:id',
    params: ById,
    response: ConversationSchema,
  }),
  updateConversation: endpoint({
    method: 'PATCH',
    path: '/v1/conversations/:id',
    params: ById,
    body: UpdateConversationRequestSchema,
    response: ConversationSchema,
  }),
  deleteConversation: endpoint({
    method: 'DELETE',
    path: '/v1/conversations/:id',
    params: ById,
  }),
  listMessages: endpoint({
    method: 'GET',
    path: '/v1/conversations/:id/messages',
    params: ById,
    query: PageQuerySchema,
    response: pageOf(MessageSchema),
  }),
  sendMessage: endpoint({
    method: 'POST',
    path: '/v1/conversations/:id/messages',
    params: ById,
    query: LiveQuery,
    body: SendMessageRequestSchema,
    events: RunEventSchema,
  }),
  getActiveRun: endpoint({
    method: 'GET',
    path: '/v1/conversations/:id/run',
    params: ById,
    response: ActiveRunSchema,
  }),
  searchMessages: endpoint({
    method: 'GET',
    path: '/v1/messages/search',
    query: SearchQuery,
    response: itemsOf(MessageSearchResultSchema),
  }),
  watchRun: endpoint({
    method: 'GET',
    path: '/v1/runs/:id/events',
    params: ById,
    query: LiveQuery,
    events: RunEventSchema,
  }),
  retryRun: endpoint({
    method: 'POST',
    path: '/v1/runs/:id/retry',
    params: ById,
    query: LiveQuery,
    events: RunEventSchema,
  }),
  cancelRun: endpoint({ method: 'POST', path: '/v1/runs/:id/cancel', params: ById }),
  createReport: endpoint({ method: 'POST', path: '/v1/reports', body: ReportRequestSchema }),

  // Approvals ---------------------------------------------------------------------------------------------
  listApprovals: endpoint({
    method: 'GET',
    path: '/v1/approvals',
    query: PageQuerySchema.extend({ status: ApprovalStatusSchema.optional() }),
    response: pageOf(ApprovalSchema),
  }),
  decideApproval: endpoint({
    method: 'POST',
    path: '/v1/approvals/:id/decision',
    params: ById,
    body: ApprovalDecisionRequestSchema,
    response: ApprovalSchema,
  }),

  // Memory ------------------------------------------------------------------------------------------------
  listMemories: endpoint({
    method: 'GET',
    path: '/v1/memories',
    query: PageQuerySchema.extend({
      kind: MemoryKindSchema.optional(),
      projectId: IdSchema.optional(),
    }),
    response: pageOf(MemorySchema).extend({ total: z.number().int() }),
  }),
  searchMemories: endpoint({
    method: 'GET',
    path: '/v1/memories/search',
    query: SearchQuery,
    response: itemsOf(MemorySearchResultSchema),
  }),
  createMemory: endpoint({
    method: 'POST',
    path: '/v1/memories',
    body: CreateMemoryRequestSchema,
    response: MemorySchema,
  }),
  getMemory: endpoint({
    method: 'GET',
    path: '/v1/memories/:id',
    params: ById,
    response: MemorySchema,
  }),
  updateMemory: endpoint({
    method: 'PATCH',
    path: '/v1/memories/:id',
    params: ById,
    body: UpdateMemoryRequestSchema,
    response: MemorySchema,
  }),
  deleteMemory: endpoint({ method: 'DELETE', path: '/v1/memories/:id', params: ById }),
  deleteAllMemories: endpoint({
    method: 'POST',
    path: '/v1/memories/delete-all',
    body: DeleteAllRequestSchema,
    response: z.object({ count: z.number().int() }),
  }),

  // Projects and to-dos --------------------------------------------------------------------------------------
  listProjects: endpoint({
    method: 'GET',
    path: '/v1/projects',
    response: itemsOf(ProjectSchema),
  }),
  createProject: endpoint({
    method: 'POST',
    path: '/v1/projects',
    body: CreateProjectRequestSchema,
    response: ProjectSchema,
  }),
  updateProject: endpoint({
    method: 'PATCH',
    path: '/v1/projects/:id',
    params: ById,
    body: UpdateProjectRequestSchema,
    response: ProjectSchema,
  }),
  deleteProject: endpoint({ method: 'DELETE', path: '/v1/projects/:id', params: ById }),
  listTodos: endpoint({
    method: 'GET',
    path: '/v1/todos',
    query: PageQuerySchema.extend({
      status: z.enum(['open', 'done']).default('open'),
      projectId: IdSchema.optional(),
    }),
    response: pageOf(TodoSchema),
  }),
  createTodo: endpoint({
    method: 'POST',
    path: '/v1/todos',
    body: CreateTodoRequestSchema,
    response: TodoSchema,
  }),
  getTodo: endpoint({
    method: 'GET',
    path: '/v1/todos/:id',
    params: ById,
    response: TodoSchema,
  }),
  updateTodo: endpoint({
    method: 'PATCH',
    path: '/v1/todos/:id',
    params: ById,
    body: UpdateTodoRequestSchema,
    response: TodoSchema,
  }),
  deleteTodo: endpoint({ method: 'DELETE', path: '/v1/todos/:id', params: ById }),

  // Agenda and notes ----------------------------------------------------------------------------------------------
  /** Everything that has a day, whoever keeps it. */
  getAgenda: endpoint({
    method: 'GET',
    path: '/v1/agenda',
    query: z.object({
      from: DateSchema,
      days: z.coerce.number().int().min(1).max(MAX_AGENDA_DAYS).default(7),
    }),
    response: AgendaSchema,
  }),
  getBriefing: endpoint({ method: 'GET', path: '/v1/agenda/briefing', response: BriefingSchema }),
  createAppointment: endpoint({
    method: 'POST',
    path: '/v1/appointments',
    body: CreateAppointmentRequestSchema,
    response: AppointmentSchema,
  }),
  /** With a day, its hours are those of the time that begins on it. */
  getAppointment: endpoint({
    method: 'GET',
    path: '/v1/appointments/:id',
    params: ById,
    query: OccurrenceQuerySchema,
    response: AppointmentSchema,
  }),
  updateAppointment: endpoint({
    method: 'PATCH',
    path: '/v1/appointments/:id',
    params: ById,
    query: UpdateOccurrenceQuerySchema,
    body: UpdateAppointmentRequestSchema,
    response: AppointmentSchema,
  }),
  /** With a day, only that time goes away. */
  deleteAppointment: endpoint({
    method: 'DELETE',
    path: '/v1/appointments/:id',
    params: ById,
    query: OccurrenceQuerySchema,
  }),
  listNotes: endpoint({
    method: 'GET',
    path: '/v1/notes',
    query: PageQuerySchema.extend({
      search: z.string().trim().max(200).optional(),
      projectId: IdSchema.optional(),
    }),
    response: pageOf(NoteSchema),
  }),
  createNote: endpoint({
    method: 'POST',
    path: '/v1/notes',
    body: CreateNoteRequestSchema,
    response: NoteSchema,
  }),
  getNote: endpoint({
    method: 'GET',
    path: '/v1/notes/:id',
    params: ById,
    response: NoteSchema,
  }),
  updateNote: endpoint({
    method: 'PATCH',
    path: '/v1/notes/:id',
    params: ById,
    body: UpdateNoteRequestSchema,
    response: NoteSchema,
  }),
  deleteNote: endpoint({ method: 'DELETE', path: '/v1/notes/:id', params: ById }),

  // Searches on the web ---------------------------------------------------------------------------------------------
  listSearches: endpoint({
    method: 'GET',
    path: '/v1/searches',
    query: PageQuerySchema.extend({ search: z.string().trim().max(200).optional() }),
    response: pageOf(SearchSchema),
  }),
  getSearch: endpoint({
    method: 'GET',
    path: '/v1/searches/:id',
    params: ById,
    response: SearchSchema,
  }),
  deleteSearch: endpoint({ method: 'DELETE', path: '/v1/searches/:id', params: ById }),
  clearSearches: endpoint({ method: 'DELETE', path: '/v1/searches' }),

  // Goals and automations ----------------------------------------------------------------------------------------
  listGoals: endpoint({
    method: 'GET',
    path: '/v1/goals',
    query: PageQuerySchema.extend({ active: QueryBoolean.optional() }),
    response: pageOf(GoalSchema),
  }),
  createGoal: endpoint({
    method: 'POST',
    path: '/v1/goals',
    body: CreateGoalRequestSchema,
    response: GoalSchema,
  }),
  getGoal: endpoint({
    method: 'GET',
    path: '/v1/goals/:id',
    params: ById,
    response: GoalDetailSchema,
  }),
  decidePlan: endpoint({
    method: 'POST',
    path: '/v1/goals/:id/plan',
    params: ById,
    body: PlanDecisionRequestSchema,
    response: GoalDetailSchema,
  }),
  cancelGoal: endpoint({
    method: 'POST',
    path: '/v1/goals/:id/cancel',
    params: ById,
    response: GoalDetailSchema,
  }),
  /** Goes on from the steps that have not succeeded. */
  resumeGoal: endpoint({
    method: 'POST',
    path: '/v1/goals/:id/resume',
    params: ById,
    response: GoalDetailSchema,
  }),
  listAutomations: endpoint({
    method: 'GET',
    path: '/v1/automations',
    response: itemsOf(AutomationSchema),
  }),
  /** For the phones that the server cannot reach, which ring by themselves. */
  listUpcomingReminders: endpoint({
    method: 'GET',
    path: '/v1/reminders/upcoming',
    response: itemsOf(UpcomingReminderSchema),
  }),
  createAutomation: endpoint({
    method: 'POST',
    path: '/v1/automations',
    body: CreateAutomationRequestSchema,
    response: AutomationCreatedSchema,
  }),
  updateAutomation: endpoint({
    method: 'PATCH',
    path: '/v1/automations/:id',
    params: ById,
    body: UpdateAutomationRequestSchema,
    response: AutomationCreatedSchema,
  }),
  deleteAutomation: endpoint({ method: 'DELETE', path: '/v1/automations/:id', params: ById }),
  listAutomationRuns: endpoint({
    method: 'GET',
    path: '/v1/automations/:id/runs',
    params: ById,
    query: PageQuerySchema,
    response: pageOf(AutomationRunSchema),
  }),
  runAutomation: endpoint({
    method: 'POST',
    path: '/v1/automations/:id/run',
    params: ById,
    response: AutomationRunSchema,
  }),
  rotateWebhook: endpoint({
    method: 'POST',
    path: '/v1/automations/:id/webhook',
    params: ById,
    response: AutomationCreatedSchema,
  }),

  // Agents, tools and permissions ------------------------------------------------------------------------------------
  listAgents: endpoint({ method: 'GET', path: '/v1/agents', response: itemsOf(AgentInfoSchema) }),
  createAgent: endpoint({
    method: 'POST',
    path: '/v1/agents',
    body: SaveCustomAgentRequestSchema,
    response: AgentInfoSchema,
  }),
  updateAgent: endpoint({
    method: 'PUT',
    path: '/v1/agents/:id',
    params: ById,
    body: SaveCustomAgentRequestSchema,
    response: AgentInfoSchema,
  }),
  deleteAgent: endpoint({ method: 'DELETE', path: '/v1/agents/:id', params: ById }),
  listTools: endpoint({ method: 'GET', path: '/v1/tools', response: itemsOf(ToolInfoSchema) }),
  setToolRule: endpoint({
    method: 'PUT',
    path: '/v1/tools/:name/rule',
    params: z.object({ name: z.string().regex(/^[a-z_]{1,64}$/) }),
    body: SetToolRuleRequestSchema,
  }),
  listPermissions: endpoint({
    method: 'GET',
    path: '/v1/permissions',
    response: itemsOf(PermissionGrantSchema),
  }),
  setPermission: endpoint({
    method: 'PUT',
    path: '/v1/permissions/:scope',
    params: z.object({ scope: ScopeSchema }),
    body: z.object({ granted: z.boolean() }),
  }),

  // Integrations ----------------------------------------------------------------------------------------------------------
  listIntegrations: endpoint({
    method: 'GET',
    path: '/v1/integrations',
    response: itemsOf(IntegrationInfoSchema),
  }),
  startGoogle: endpoint({
    method: 'POST',
    path: '/v1/integrations/google/start',
    body: StartOAuthRequestSchema,
    response: StartOAuthResponseSchema,
  }),
  completeGoogle: endpoint({
    method: 'POST',
    path: '/v1/integrations/google/complete',
    body: CompleteOAuthRequestSchema,
  }),
  connectHomeAssistant: endpoint({
    method: 'PUT',
    path: '/v1/integrations/home_assistant',
    body: ConnectHomeAssistantRequestSchema,
  }),
  connectHttpApi: endpoint({
    method: 'PUT',
    path: '/v1/integrations/http_api',
    body: ConnectHttpApiRequestSchema,
  }),
  connectDevice: endpoint({
    method: 'PUT',
    path: '/v1/integrations/device',
    body: ConnectDeviceRequestSchema,
  }),
  disconnectIntegration: endpoint({
    method: 'DELETE',
    path: '/v1/integrations/:provider',
    params: z.object({ provider: IntegrationProviderSchema }),
  }),

  // Photos ------------------------------------------------------------------------------------------------------------------
  /** A photo for the next message. If it is not sent, after a day it is gone. */
  uploadImage: endpoint({
    method: 'POST',
    path: '/v1/images',
    query: FileNameQuery,
    upload: true,
    response: ImageAttachmentSchema,
  }),
  getImage: endpoint({ method: 'GET', path: '/v1/images/:id', params: ById, binary: true }),
  /** Only as long as no message holds it: from then on it goes away with the conversation. */
  deleteImage: endpoint({ method: 'DELETE', path: '/v1/images/:id', params: ById }),

  // Documents ---------------------------------------------------------------------------------------------------------------
  listDocuments: endpoint({
    method: 'GET',
    path: '/v1/documents',
    query: PageQuerySchema.extend({ projectId: IdSchema.optional() }),
    response: pageOf(DocumentSchema),
  }),
  uploadDocument: endpoint({
    method: 'POST',
    path: '/v1/documents',
    query: FileNameQuery.extend({ projectId: IdSchema.optional() }),
    upload: true,
    response: DocumentSchema,
  }),
  /** Keeps an answer as a document, with its sources. */
  saveAnswer: endpoint({
    method: 'POST',
    path: '/v1/documents/answers',
    body: AnswerReferenceSchema,
    response: DocumentSchema,
  }),
  searchDocuments: endpoint({
    method: 'GET',
    path: '/v1/documents/search',
    query: SearchQuery,
    response: itemsOf(DocumentSearchResultSchema),
  }),
  readDocument: endpoint({
    method: 'GET',
    path: '/v1/documents/:id/content',
    params: ById,
    query: z.object({ offset: z.coerce.number().int().min(0).max(10_000_000).default(0) }),
    response: DocumentContentSchema,
  }),
  deleteDocument: endpoint({ method: 'DELETE', path: '/v1/documents/:id', params: ById }),

  // Finance -------------------------------------------------------------------------------------------------------------------
  listTransactions: endpoint({
    method: 'GET',
    path: '/v1/finance/transactions',
    query: PageQuerySchema.extend({
      from: DateSchema.optional(),
      to: DateSchema.optional(),
      category: z.string().trim().max(60).optional(),
    }),
    response: pageOf(TransactionSchema),
  }),
  createTransaction: endpoint({
    method: 'POST',
    path: '/v1/finance/transactions',
    body: CreateTransactionRequestSchema,
    response: TransactionSchema,
  }),
  deleteTransaction: endpoint({
    method: 'DELETE',
    path: '/v1/finance/transactions/:id',
    params: ById,
  }),
  getFinanceSummary: endpoint({
    method: 'GET',
    path: '/v1/finance/summary',
    query: z.object({ from: DateSchema, to: DateSchema }),
    /** One entry for each currency. */
    response: itemsOf(FinanceSummarySchema),
  }),

  // Voice ---------------------------------------------------------------------------------------------------------------------
  createVoiceSession: endpoint({
    method: 'POST',
    path: '/v1/voice/sessions',
    body: CreateVoiceSessionRequestSchema,
    response: VoiceSessionSchema,
  }),
  connectVoiceSession: endpoint({
    method: 'POST',
    path: '/v1/voice/sessions/:id/connect',
    params: ById,
    body: ConnectVoiceRequestSchema,
    response: ConnectVoiceResponseSchema,
  }),
  /** Sent while the call is open. Without it the server considers the call over. */
  sendVoiceHeartbeat: endpoint({
    method: 'POST',
    path: '/v1/voice/sessions/:id/heartbeat',
    params: ById,
    response: VoiceHeartbeatResponseSchema,
  }),
  callVoiceTool: endpoint({
    method: 'POST',
    path: '/v1/voice/sessions/:id/tool-calls',
    params: ById,
    body: VoiceToolCallRequestSchema,
    response: VoiceToolCallResponseSchema,
  }),
  addVoiceTranscript: endpoint({
    method: 'POST',
    path: '/v1/voice/sessions/:id/transcripts',
    params: ById,
    body: VoiceTranscriptRequestSchema,
    response: MessageSchema,
  }),
  endVoiceSession: endpoint({
    method: 'POST',
    path: '/v1/voice/sessions/:id/end',
    params: ById,
  }),
  transcribe: endpoint({
    method: 'POST',
    path: '/v1/voice/transcriptions',
    upload: true,
    response: TranscriptionResponseSchema,
  }),
  speak: endpoint({
    method: 'POST',
    path: '/v1/voice/speech',
    body: SpeakRequestSchema,
    binary: true,
  }),
  /** What JARVIS can have in itself: the natural voice, and the ears of private listening. */
  getOwnModel: endpoint({
    method: 'GET',
    path: '/v1/voice/own/:model',
    params: ByModel,
    response: OwnModelSchema,
  }),
  /** Begins to fetch it, or goes on from where it was. */
  fetchOwnModel: endpoint({
    method: 'POST',
    path: '/v1/voice/own/:model',
    params: ByModel,
    response: OwnModelSchema,
  }),
  /** Also while it is arriving. */
  removeOwnModel: endpoint({
    method: 'DELETE',
    path: '/v1/voice/own/:model',
    params: ByModel,
    response: OwnModelSchema,
  }),
  /** It will be needed in a moment, and takes a couple of seconds to wake up. */
  wakeOwnModel: endpoint({
    method: 'POST',
    path: '/v1/voice/own/:model/wake',
    params: ByModel,
  }),

  // Notifications and phone -----------------------------------------------------------------------------------------------------
  listNotifications: endpoint({
    method: 'GET',
    path: '/v1/notifications',
    query: PageQuerySchema,
    response: pageOf(NotificationSchema).extend({ unread: z.number().int() }),
  }),
  readNotifications: endpoint({
    method: 'POST',
    path: '/v1/notifications/read',
    /** Null marks all of them. */
    body: z.object({ id: IdSchema.nullable() }),
  }),
  registerPushDevice: endpoint({
    method: 'PUT',
    path: '/v1/push-device',
    body: RegisterPushDeviceRequestSchema,
  }),
  unregisterPushDevice: endpoint({ method: 'DELETE', path: '/v1/push-device' }),
  listDeviceCommands: endpoint({
    method: 'GET',
    path: '/v1/device-commands',
    response: itemsOf(DeviceCommandSchema),
  }),
  completeDeviceCommand: endpoint({
    method: 'POST',
    path: '/v1/device-commands/:id/result',
    params: ById,
    body: DeviceCommandResultRequestSchema,
  }),

  // Computers -------------------------------------------------------------------------------------
  listComputers: endpoint({
    method: 'GET',
    path: '/v1/computers',
    response: itemsOf(ComputerSchema),
  }),
  /** A code that links a computer, once and within a few minutes. */
  createComputerCode: endpoint({
    method: 'POST',
    path: '/v1/computers/code',
    response: ComputerCodeSchema,
  }),
  renameComputer: endpoint({
    method: 'PATCH',
    path: '/v1/computers/:id',
    params: ById,
    body: z.object({ name: ComputerNameSchema }),
    response: ComputerSchema,
  }),
  /** Its token stops working at once, and so does everything it was doing. */
  removeComputer: endpoint({ method: 'DELETE', path: '/v1/computers/:id', params: ById }),
  /** Stops everything that is going on, on every computer. */
  stopComputers: endpoint({
    method: 'POST',
    path: '/v1/computers/stop',
    response: z.object({ stopped: z.number().int() }),
  }),
  listComputerTasks: endpoint({
    method: 'GET',
    path: '/v1/computer-tasks',
    query: PageQuerySchema.extend({ active: QueryBoolean.default(false) }),
    response: pageOf(ComputerTaskSchema),
  }),
  watchComputerTask: endpoint({
    method: 'GET',
    path: '/v1/computer-tasks/:id',
    params: ById,
    query: LiveQuery,
    events: ComputerTaskEventSchema,
  }),
  stopComputerTask: endpoint({
    method: 'POST',
    path: '/v1/computer-tasks/:id/stop',
    params: ById,
  }),
  undoComputerTask: endpoint({
    method: 'POST',
    path: '/v1/computer-tasks/:id/undo',
    params: ById,
    response: z.object({ restored: z.array(z.string()) }),
  }),

  // Called by the computers -----------------------------------------------------------------------
  linkComputer: endpoint({
    method: 'POST',
    path: '/v1/computer/link',
    public: true,
    body: LinkComputerRequestSchema,
    response: LinkComputerResponseSchema,
  }),
  unlinkComputer: endpoint({ method: 'DELETE', path: '/v1/computer/link', computer: true }),
  followCommands: endpoint({
    method: 'POST',
    path: '/v1/computer/commands',
    computer: true,
    body: FollowCommandsRequestSchema,
    events: ComputerCommandSchema,
  }),
  /** Every 25 seconds. False when the server has lost the channel: it must be opened again. */
  confirmPresence: endpoint({
    method: 'POST',
    path: '/v1/computer/presence',
    computer: true,
    body: z.object({ profile: ComputerProfileSchema }),
    response: z.object({ connected: z.boolean() }),
  }),
  answerRequest: endpoint({
    method: 'POST',
    path: '/v1/computer/requests/:id',
    computer: true,
    params: ById,
    body: ComputerReplySchema,
  }),
  reportTask: endpoint({
    method: 'POST',
    path: '/v1/computer/tasks/:id',
    computer: true,
    params: ById,
    body: TaskReportSchema,
    response: TaskReportAnswerSchema,
  }),
};
