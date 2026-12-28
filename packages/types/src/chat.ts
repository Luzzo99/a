import { z } from 'zod';
import { ErrorCodeSchema, IdSchema, TimestampSchema } from './common';
import { ApprovalSchema } from './permissions';
import { CitationsSchema, NO_CITATIONS } from './research';

export const MessageRoleSchema = z.enum(['user', 'assistant']);
export type MessageRole = z.infer<typeof MessageRoleSchema>;

export const ToolActivityStatusSchema = z.enum([
  'running',
  'completed',
  'failed',
  'denied',
  'awaiting_approval',
]);
export type ToolActivityStatus = z.infer<typeof ToolActivityStatusSchema>;

/**
 * What a tool was used for: to read what JARVIS already has, to look for something outside, to change
 * something, or to give a part of the work to another agent.
 */
export const ToolActivityKindSchema = z.enum(['read', 'search', 'action', 'delegate']);
export type ToolActivityKind = z.infer<typeof ToolActivityKindSchema>;

export const ToolActivitySchema = z.object({
  callId: z.string(),
  tool: z.string(),
  title: z.string(),
  summary: z.string(),
  status: ToolActivityStatusSchema,
  /** Missing from the answers of the first versions. */
  kind: ToolActivityKindSchema.optional(),
  /** Who used it or was given the work, when it is not the agent that answers. */
  agentId: z.string().optional(),
});
export type ToolActivity = z.infer<typeof ToolActivitySchema>;

/** What was asked: something to answer, to look for, to do, or a job made of several steps. */
export const IntentSchema = z.enum(['question', 'search', 'command', 'job']);
export type Intent = z.infer<typeof IntentSchema>;

const MANY_ACTIONS = 3;

/**
 * How JARVIS has understood a request, judged on what it does to answer and not on what it says. Null
 * when the activities do not tell, because they were stored before they had a kind.
 */
export function intentOf(
  activities: readonly Pick<ToolActivity, 'kind' | 'agentId'>[],
): Intent | null {
  if (activities.some((activity) => !activity.kind)) return null;
  // What the other agents do is part of the work given to them.
  const kinds = activities.filter(({ agentId, kind }) => !agentId || kind === 'delegate');
  const count = (wanted: ToolActivityKind) => kinds.filter(({ kind }) => kind === wanted).length;
  const actions = count('action');
  if (count('delegate') > 0 || actions >= MANY_ACTIONS || (actions > 0 && count('search') > 0)) {
    return 'job';
  }
  if (actions > 0) return 'command';
  return kinds.length > 0 ? 'search' : 'question';
}

/** How many photos and files can go with a message. */
export const MAX_ATTACHMENTS = 6;
/** The app makes the photos smaller before sending them. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export const ImageAttachmentSchema = z.object({
  kind: z.literal('image'),
  id: IdSchema,
  name: z.string(),
  /** In pixels: whoever shows it knows how much room it needs before it arrives. */
  width: z.number().int().min(1),
  height: z.number().int().min(1),
});
export type ImageAttachment = z.infer<typeof ImageAttachmentSchema>;

/** What goes with a message: a photo, or one of the documents of the user, which can be deleted later. */
export const AttachmentSchema = z.discriminatedUnion('kind', [
  ImageAttachmentSchema,
  z.object({ kind: z.literal('document'), id: IdSchema, name: z.string() }),
]);
export type Attachment = z.infer<typeof AttachmentSchema>;

export const CorrectionReasonSchema = z.enum([
  'wrong',
  'misunderstood',
  'incomplete',
  'too_long',
  'tone',
  /** Only the words of the user tell what is wrong. */
  'other',
]);
export type CorrectionReason = z.infer<typeof CorrectionReasonSchema>;

/** Says that a message corrects an answer of JARVIS, which one and why. */
export const CorrectionSchema = z.object({ messageId: IdSchema, reason: CorrectionReasonSchema });
export type Correction = z.infer<typeof CorrectionSchema>;

export const MessageSchema = z.object({
  id: IdSchema,
  conversationId: IdSchema,
  role: MessageRoleSchema,
  content: z.string(),
  agentId: z.string().nullable(),
  runId: IdSchema.nullable(),
  source: z.enum(['text', 'voice', 'automation']),
  attachments: z.array(AttachmentSchema).default([]),
  correction: CorrectionSchema.nullable().default(null),
  activities: z.array(ToolActivitySchema),
  citations: CitationsSchema.default(NO_CITATIONS),
  createdAt: TimestampSchema,
});
export type Message = z.infer<typeof MessageSchema>;

export const ConversationSchema = z.object({
  id: IdSchema,
  title: z.string().nullable(),
  agentId: z.string(),
  projectId: IdSchema.nullable(),
  archived: z.boolean(),
  lastMessagePreview: z.string().nullable(),
  lastMessageAt: TimestampSchema.nullable(),
  createdAt: TimestampSchema,
});
export type Conversation = z.infer<typeof ConversationSchema>;

export const CreateConversationRequestSchema = z.object({
  agentId: z.string().max(80).default('personal'),
  projectId: IdSchema.nullable().default(null),
  title: z.string().trim().min(1).max(120).optional(),
});
export type CreateConversationRequest = z.input<typeof CreateConversationRequestSchema>;

export const UpdateConversationRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    archived: z.boolean(),
    projectId: IdSchema.nullable(),
  })
  .partial();
export type UpdateConversationRequest = z.infer<typeof UpdateConversationRequestSchema>;

export const MESSAGE_MAX_LENGTH = 16_000;

export const SendMessageRequestSchema = z
  .object({
    /** It can be empty when something is attached, or when the reason of a correction is enough. */
    content: z.string().trim().max(MESSAGE_MAX_LENGTH),
    /** Already sent to the server, each one by itself. */
    attachments: z
      .array(z.object({ kind: z.enum(['image', 'document']), id: IdSchema }))
      .max(MAX_ATTACHMENTS)
      .default([]),
    correction: CorrectionSchema.nullable().default(null),
    /** Said aloud: the answer will be listened to. */
    spoken: z.boolean().default(false),
    /**
     * How much of the last answer, in characters, had been read aloud when the user began to talk
     * over it. Null when nobody was interrupted.
     */
    heard: z.number().int().min(0).max(1_000_000).nullable().default(null),
    /** Generated by the client so that a retried request does not create a second message. */
    clientMessageId: IdSchema.optional(),
  })
  .refine(
    ({ content, attachments, correction }) =>
      content.length > 0 ||
      attachments.length > 0 ||
      (correction !== null && correction.reason !== 'other'),
    { path: ['content'], error: 'Scrivi qualcosa o allega un file' },
  );
export type SendMessageRequest = z.input<typeof SendMessageRequestSchema>;

export const MessageSearchResultSchema = z.object({
  messageId: IdSchema,
  conversationId: IdSchema,
  conversationTitle: z.string().nullable(),
  role: MessageRoleSchema,
  snippet: z.string(),
  createdAt: TimestampSchema,
});
export type MessageSearchResult = z.infer<typeof MessageSearchResultSchema>;

export const RunStatusSchema = z.enum([
  'queued',
  'running',
  'awaiting_approval',
  'completed',
  'failed',
  'cancelled',
]);
export type RunStatus = z.infer<typeof RunStatusSchema>;

/** Events of one agent run, delivered over Server-Sent Events. */
export const ReportReasonSchema = z.enum(['offensive', 'dangerous', 'wrong', 'other']);
export type ReportReason = z.infer<typeof ReportReasonSchema>;

/** Something JARVIS has written: a message, or the result of a goal. */
export const AnswerReferenceSchema = z.object({ kind: z.enum(['message', 'goal']), id: IdSchema });
export type AnswerReference = z.infer<typeof AnswerReferenceSchema>;

/** Tells whoever runs the server that JARVIS should not have written something. */
export const ReportRequestSchema = AnswerReferenceSchema.extend({
  reason: ReportReasonSchema,
  note: z.string().trim().max(1_000).default(''),
});
export type ReportRequest = z.input<typeof ReportRequestSchema>;

export const RunEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('run.snapshot'),
    runId: IdSchema,
    status: RunStatusSchema,
    text: z.string(),
    activities: z.array(ToolActivitySchema),
  }),
  z.object({
    type: z.literal('run.started'),
    runId: IdSchema,
    agentId: z.string(),
    /** Present when the run answers a chat message. */
    userMessage: MessageSchema.nullable(),
  }),
  z.object({
    type: z.literal('run.delta'),
    runId: IdSchema,
    /** Length of the text before this delta: lets a client detect gaps and duplicates. */
    offset: z.number().int().min(0),
    text: z.string(),
  }),
  z.object({ type: z.literal('run.tool'), runId: IdSchema, activity: ToolActivitySchema }),
  z.object({
    type: z.literal('run.approval_required'),
    runId: IdSchema,
    approvals: z.array(ApprovalSchema),
  }),
  z.object({
    type: z.literal('run.completed'),
    runId: IdSchema,
    message: MessageSchema.nullable(),
  }),
  z.object({
    type: z.literal('run.failed'),
    runId: IdSchema,
    error: z.object({ code: ErrorCodeSchema, message: z.string() }),
  }),
  z.object({ type: z.literal('run.cancelled'), runId: IdSchema }),
]);
export type RunEvent = z.infer<typeof RunEventSchema>;

/** Events after which a run produces nothing more until the user acts. */
export const RUN_STOP_EVENTS: ReadonlySet<RunEvent['type']> = new Set([
  'run.approval_required',
  'run.completed',
  'run.failed',
  'run.cancelled',
]);
