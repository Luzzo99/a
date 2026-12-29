import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common';

/** What a tool can do to the world. Drives the approval policy. */
export const ToolRiskSchema = z.enum([
  /** Reads data JARVIS already stores for the user. */
  'read_internal',
  /** Reads from a connected or public service. */
  'read_external',
  /** Changes data inside JARVIS (reminders, notes, memories). */
  'write_internal',
  /** Changes something outside JARVIS that can be undone (calendar event, light). */
  'write_external',
  /** Irreversible, costly, security relevant or addressed to other people. */
  'sensitive',
]);
export type ToolRisk = z.infer<typeof ToolRiskSchema>;

export const ScopeSchema = z.enum([
  'web:read',
  'google.calendar:read',
  'google.calendar:write',
  'google.gmail:read',
  'google.gmail:send',
  'google.contacts:read',
  'google.drive:read',
  'device.calendar:read',
  'device.calendar:write',
  'device.contacts:read',
  'home:read',
  'home:control',
  'http:call',
  'computer:read',
  'computer:write',
  'computer:run',
]);
export type Scope = z.infer<typeof ScopeSchema>;

export const ToolRuleSchema = z.enum(['always_allow', 'always_ask', 'never']);
export type ToolRule = z.infer<typeof ToolRuleSchema>;

export const ApprovalReasonSchema = z.enum([
  'sensitive_action',
  'mode_requires_confirmation',
  'untrusted_context',
  'unverified_url',
  'scope_grant_required',
  'user_rule',
  /** Nobody knows who has asked: a locked phone passes on the words of whoever is near it. */
  'unrecognized',
]);
export type ApprovalReason = z.infer<typeof ApprovalReasonSchema>;

export const ApprovalStatusSchema = z.enum([
  'pending',
  'approved',
  'denied',
  'expired',
  'cancelled',
]);
export type ApprovalStatus = z.infer<typeof ApprovalStatusSchema>;

export const ApprovalSchema = z.object({
  id: IdSchema,
  runId: IdSchema,
  goalId: IdSchema.nullable(),
  conversationId: IdSchema.nullable(),
  agentId: z.string(),
  tool: z.string(),
  toolTitle: z.string(),
  risk: ToolRiskSchema,
  reason: ApprovalReasonSchema,
  summary: z.string(),
  args: z.record(z.string(), z.unknown()),
  grantScopes: z.array(ScopeSchema),
  status: ApprovalStatusSchema,
  expiresAt: TimestampSchema,
  decidedAt: TimestampSchema.nullable(),
  createdAt: TimestampSchema,
});
export type Approval = z.infer<typeof ApprovalSchema>;

export const ApprovalDecisionRequestSchema = z.object({
  decision: z.enum(['approve', 'deny']),
  note: z.string().trim().max(500).optional(),
  /** Stop asking for this tool. Ignored for sensitive tools. */
  remember: z.boolean().default(false),
});
export type ApprovalDecisionRequest = z.input<typeof ApprovalDecisionRequestSchema>;

export const ToolInfoSchema = z.object({
  name: z.string(),
  title: z.string(),
  description: z.string(),
  risk: ToolRiskSchema,
  scopes: z.array(ScopeSchema),
  rule: ToolRuleSchema.nullable(),
});
export type ToolInfo = z.infer<typeof ToolInfoSchema>;

export const SetToolRuleRequestSchema = z.object({ rule: ToolRuleSchema.nullable() });

export const PermissionGrantSchema = z.object({
  scope: ScopeSchema,
  title: z.string(),
  description: z.string(),
  granted: z.boolean(),
  grantedAt: TimestampSchema.nullable(),
});
export type PermissionGrant = z.infer<typeof PermissionGrantSchema>;
