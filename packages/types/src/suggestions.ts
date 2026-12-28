import { z } from 'zod';
import { IdSchema } from './common';
import { ToolRuleSchema } from './permissions';

/**
 * - `problem`: something that keeps going wrong.
 * - `resume`: a job left half done.
 * - `habit`: something that is always done, or answered, in the same way.
 * - `discover`: a tool that would help and is not in use.
 */
export const SuggestionKindSchema = z.enum(['problem', 'resume', 'habit', 'discover']);
export type SuggestionKind = z.infer<typeof SuggestionKindSchema>;

/** What a suggestion offers to do. Nothing of it happens before the user presses. */
export const SuggestionActionSchema = z.discriminatedUnion('type', [
  /** Opens a page, told in the same way as in the notifications. */
  z.object({
    type: z.literal('open'),
    label: z.string(),
    data: z.record(z.string(), z.string()),
  }),
  /** Writes to JARVIS, in a new conversation. */
  z.object({
    type: z.literal('ask'),
    label: z.string(),
    text: z.string(),
    agentId: z.string(),
    projectId: IdSchema.nullable(),
  }),
  /** Decides how much a tool may do on its own. The app asks to confirm it. */
  z.object({
    type: z.literal('rule'),
    label: z.string(),
    tool: z.string(),
    toolTitle: z.string(),
    rule: ToolRuleSchema,
  }),
]);
export type SuggestionAction = z.infer<typeof SuggestionActionSchema>;

/** Something JARVIS has noticed in the user's own data, without asking any model. */
export const SuggestionSchema = z.object({
  /** Tells it from the others, also after it has been put aside. */
  key: z.string(),
  kind: SuggestionKindSchema,
  title: z.string(),
  text: z.string(),
  action: SuggestionActionSchema,
});
export type Suggestion = z.infer<typeof SuggestionSchema>;

export const DismissSuggestionRequestSchema = z.object({ key: z.string().min(1).max(200) });
