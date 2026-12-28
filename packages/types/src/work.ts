import { z } from 'zod';
import { DateSchema, IdSchema, TimestampSchema, TimezoneSchema } from './common';
import { ApprovalSchema } from './permissions';
import { CitationsSchema, NO_CITATIONS } from './research';
import { AutonomyModeSchema } from './settings';

// --- Projects and to-dos ---------------------------------------------------

export const ProjectSchema = z.object({
  id: IdSchema,
  name: z.string(),
  description: z.string(),
  status: z.enum(['active', 'completed', 'archived']),
  openTodos: z.number().int(),
  doneTodos: z.number().int(),
  createdAt: TimestampSchema,
});
export type Project = z.infer<typeof ProjectSchema>;

export const CreateProjectRequestSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2_000).default(''),
});
export type CreateProjectRequest = z.input<typeof CreateProjectRequestSchema>;

export const UpdateProjectRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(2_000),
    status: z.enum(['active', 'completed', 'archived']),
  })
  .partial();

export const TodoPrioritySchema = z.enum(['low', 'normal', 'high']);
export const TodoSchema = z.object({
  id: IdSchema,
  projectId: IdSchema.nullable(),
  title: z.string(),
  notes: z.string(),
  priority: TodoPrioritySchema,
  dueAt: TimestampSchema.nullable(),
  completedAt: TimestampSchema.nullable(),
  createdAt: TimestampSchema,
});
export type Todo = z.infer<typeof TodoSchema>;

export const CreateTodoRequestSchema = z.object({
  title: z.string().trim().min(1).max(200),
  notes: z.string().trim().max(4_000).default(''),
  priority: TodoPrioritySchema.default('normal'),
  dueAt: TimestampSchema.nullable().default(null),
  projectId: IdSchema.nullable().default(null),
});
export type CreateTodoRequest = z.input<typeof CreateTodoRequestSchema>;

export const UpdateTodoRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    notes: z.string().trim().max(4_000),
    priority: TodoPrioritySchema,
    dueAt: TimestampSchema.nullable(),
    projectId: IdSchema.nullable(),
    completed: z.boolean(),
  })
  .partial();
export type UpdateTodoRequest = z.infer<typeof UpdateTodoRequestSchema>;

// --- Goals (multi-agent work) ----------------------------------------------

export const GoalStatusSchema = z.enum([
  'planning',
  'awaiting_plan_approval',
  'running',
  'awaiting_approval',
  'completed',
  'partial',
  'failed',
  'cancelled',
]);
export type GoalStatus = z.infer<typeof GoalStatusSchema>;

export const FINISHED_GOAL_STATUSES: ReadonlySet<GoalStatus> = new Set([
  'completed',
  'partial',
  'failed',
  'cancelled',
]);

export const GoalStepStatusSchema = z.enum([
  'pending',
  'running',
  'awaiting_approval',
  'completed',
  'failed',
  'skipped',
  'cancelled',
]);
export type GoalStepStatus = z.infer<typeof GoalStepStatusSchema>;

export const GoalStepSchema = z.object({
  id: IdSchema,
  key: z.string(),
  position: z.number().int(),
  title: z.string(),
  agentId: z.string(),
  dependsOn: z.array(z.string()),
  successCriteria: z.string(),
  status: GoalStepStatusSchema,
  attempts: z.number().int(),
  output: z.string().nullable(),
  error: z.string().nullable(),
  verification: z.object({ passed: z.boolean(), issues: z.array(z.string()) }).nullable(),
  startedAt: TimestampSchema.nullable(),
  finishedAt: TimestampSchema.nullable(),
});
export type GoalStep = z.infer<typeof GoalStepSchema>;

export const GoalSchema = z.object({
  id: IdSchema,
  objective: z.string(),
  mode: AutonomyModeSchema,
  status: GoalStatusSchema,
  progress: z.number().min(0).max(1),
  result: z.string().nullable(),
  error: z.string().nullable(),
  conversationId: IdSchema.nullable(),
  automationId: IdSchema.nullable(),
  createdAt: TimestampSchema,
  finishedAt: TimestampSchema.nullable(),
});
export type Goal = z.infer<typeof GoalSchema>;

export const GoalDetailSchema = GoalSchema.extend({
  /** Of the result. */
  citations: CitationsSchema.default(NO_CITATIONS),
  steps: z.array(GoalStepSchema),
  approvals: z.array(ApprovalSchema),
});
export type GoalDetail = z.infer<typeof GoalDetailSchema>;

export const CreateGoalRequestSchema = z.object({
  objective: z.string().trim().min(5).max(4_000),
  /** Defaults to the mode in the user's settings. */
  mode: AutonomyModeSchema.optional(),
  conversationId: IdSchema.nullable().default(null),
});
export type CreateGoalRequest = z.input<typeof CreateGoalRequestSchema>;

export const PlanDecisionRequestSchema = z.object({ decision: z.enum(['approve', 'reject']) });

// --- Automations -----------------------------------------------------------

export const AutomationTriggerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('once'), at: TimestampSchema }),
  z.object({
    type: z.literal('cron'),
    /** Five-field cron expression evaluated in `timezone`. */
    expression: z.string().trim().min(9).max(100),
    timezone: TimezoneSchema,
  }),
  z.object({ type: z.literal('webhook') }),
]);
export type AutomationTrigger = z.infer<typeof AutomationTriggerSchema>;

export const AutomationActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('reminder'), message: z.string().trim().min(1).max(500) }),
  z.object({ type: z.literal('goal'), objective: z.string().trim().min(5).max(4_000) }),
  /** The day in a few words: see `BriefingSchema`. */
  z.object({ type: z.literal('briefing') }),
]);
export type AutomationAction = z.infer<typeof AutomationActionSchema>;

export const AutomationSchema = z.object({
  id: IdSchema,
  name: z.string(),
  trigger: AutomationTriggerSchema,
  action: AutomationActionSchema,
  enabled: z.boolean(),
  nextRunAt: TimestampSchema.nullable(),
  lastRunAt: TimestampSchema.nullable(),
  runCount: z.number().int(),
  createdAt: TimestampSchema,
});
export type Automation = z.infer<typeof AutomationSchema>;

export const CreateAutomationRequestSchema = z.object({
  name: z.string().trim().min(1).max(120),
  trigger: AutomationTriggerSchema,
  action: AutomationActionSchema,
});
export type CreateAutomationRequest = z.infer<typeof CreateAutomationRequestSchema>;

export const UpdateAutomationRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    trigger: AutomationTriggerSchema,
    action: AutomationActionSchema,
    enabled: z.boolean(),
  })
  .partial();
export type UpdateAutomationRequest = z.infer<typeof UpdateAutomationRequestSchema>;

/** The webhook URL contains a secret and is returned only when it is created or rotated. */
export const AutomationCreatedSchema = z.object({
  automation: AutomationSchema,
  webhookUrl: z.string().nullable(),
});
export type AutomationCreated = z.infer<typeof AutomationCreatedSchema>;

export const AutomationRunSchema = z.object({
  id: IdSchema,
  automationId: IdSchema,
  scheduledFor: TimestampSchema,
  status: z.enum(['running', 'completed', 'failed']),
  goalId: IdSchema.nullable(),
  error: z.string().nullable(),
  createdAt: TimestampSchema,
});
export type AutomationRun = z.infer<typeof AutomationRunSchema>;

/** One of the next times the user is told something at an hour that is already known. */
export const UpcomingReminderSchema = z.object({
  kind: z.enum(['reminder', 'briefing', 'appointment']),
  /** Of the automation or of the appointment. */
  id: IdSchema,
  title: z.string(),
  message: z.string(),
  at: TimestampSchema,
  /** Of the agenda, to be shown to who opens it. */
  day: DateSchema,
});
export type UpcomingReminder = z.infer<typeof UpcomingReminderSchema>;

// --- Finance ledger ----------------------------------------------------------

export const TransactionSchema = z.object({
  id: IdSchema,
  kind: z.enum(['income', 'expense']),
  amountCents: z.number().int().positive(),
  currency: z.string().length(3),
  category: z.string(),
  description: z.string(),
  occurredOn: DateSchema,
  createdAt: TimestampSchema,
});
export type Transaction = z.infer<typeof TransactionSchema>;

export const CreateTransactionRequestSchema = z.object({
  kind: z.enum(['income', 'expense']),
  amountCents: z.number().int().positive().max(100_000_000_00),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .default('EUR'),
  category: z.string().trim().min(1).max(60),
  description: z.string().trim().max(300).default(''),
  occurredOn: DateSchema,
});
export type CreateTransactionRequest = z.input<typeof CreateTransactionRequestSchema>;

export const FinanceSummarySchema = z.object({
  currency: z.string(),
  from: DateSchema,
  to: DateSchema,
  incomeCents: z.number().int(),
  expenseCents: z.number().int(),
  byCategory: z.array(
    z.object({
      category: z.string(),
      kind: z.enum(['income', 'expense']),
      totalCents: z.number().int(),
    }),
  ),
});
export type FinanceSummary = z.infer<typeof FinanceSummarySchema>;
