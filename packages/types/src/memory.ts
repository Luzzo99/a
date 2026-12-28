import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common';

/** A `lesson` tells JARVIS how to work: it comes from what the user corrects. */
export const MemoryKindSchema = z.enum(['fact', 'preference', 'lesson', 'project', 'episode']);
export type MemoryKind = z.infer<typeof MemoryKindSchema>;

export const MemorySourceSchema = z.enum(['user', 'conversation', 'agent']);
export type MemorySource = z.infer<typeof MemorySourceSchema>;

export const MEMORY_MAX_LENGTH = 1_000;

export const MemorySchema = z.object({
  id: IdSchema,
  kind: MemoryKindSchema,
  content: z.string(),
  importance: z.number().min(0).max(1),
  pinned: z.boolean(),
  projectId: IdSchema.nullable(),
  /** How many times the user had to say it. None when a lesson was written by hand. */
  corrections: z.number().int().min(0).default(0),
  source: MemorySourceSchema,
  conversationId: IdSchema.nullable(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type Memory = z.infer<typeof MemorySchema>;

export const CreateMemoryRequestSchema = z.object({
  kind: MemoryKindSchema.default('fact'),
  content: z.string().trim().min(3).max(MEMORY_MAX_LENGTH),
  importance: z.number().min(0).max(1).default(0.6),
  pinned: z.boolean().default(false),
  projectId: IdSchema.nullable().default(null),
});
export type CreateMemoryRequest = z.input<typeof CreateMemoryRequestSchema>;

export const UpdateMemoryRequestSchema = z
  .object({
    kind: MemoryKindSchema,
    content: z.string().trim().min(3).max(MEMORY_MAX_LENGTH),
    importance: z.number().min(0).max(1),
    pinned: z.boolean(),
    projectId: IdSchema.nullable(),
  })
  .partial();
export type UpdateMemoryRequest = z.infer<typeof UpdateMemoryRequestSchema>;

export const MemorySearchResultSchema = z.object({ memory: MemorySchema, score: z.number() });
export type MemorySearchResult = z.infer<typeof MemorySearchResultSchema>;
