import { z } from 'zod';
import { TimestampSchema } from './common';

/** What a shortcut that has not worked yet still lacks, as far as its requests can tell. */
export const SiriProblemSchema = z.enum(['action', 'address', 'method', 'words']);
export type SiriProblem = z.infer<typeof SiriProblemSchema>;

/** The shortcut with which Siri asks JARVIS something aloud. One for each person. */
export const SiriCommandSchema = z.object({
  createdAt: TimestampSchema,
  /** When its first words arrived. Null until the present address has been tried. */
  provedAt: TimestampSchema.nullable(),
  /** The trial counts too: until the first question it is the same moment. */
  lastUsedAt: TimestampSchema.nullable(),
  /** One has already worked with the address of before: only that has to change in it. */
  isRenewed: z.boolean(),
  problem: SiriProblemSchema.nullable(),
  /** Whoever asks may hear everything, and not only what fills the day of the user. */
  tellsAll: z.boolean(),
});
export type SiriCommand = z.infer<typeof SiriCommandSchema>;

export const SiriStateSchema = z.object({ command: SiriCommandSchema.nullable() });
export const UpdateSiriRequestSchema = z.object({ tellsAll: z.boolean() });

export const SiriCommandCreatedSchema = z.object({
  command: SiriCommandSchema,
  /** What follows the address of the server, with the key inside. Given only this once. */
  path: z.string(),
});
export type SiriCommandCreated = z.infer<typeof SiriCommandCreatedSchema>;
