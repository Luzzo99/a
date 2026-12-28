import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common';

/** A page of the web that a text comes from. Its address and its title are written by others. */
export const SourceSchema = z.object({
  url: z.string(),
  title: z.string(),
  /** JARVIS opened it. Otherwise it only knows what a search said of it. */
  read: z.boolean(),
});
export type Source = z.infer<typeof SourceSchema>;

/** What a text of JARVIS rests on, and what in it rests on nothing that was read. */
export const CitationsSchema = z.object({
  /** Those that the text mentions come first. */
  sources: z.array(SourceSchema),
  /** Addresses in the text that were in no page, document or message: they may not exist. */
  unverifiedLinks: z.array(z.string()),
  /** Addresses of the offers in the text whose price was in nothing that was read. */
  unverifiedPrices: z.array(z.string()),
});
export type Citations = z.infer<typeof CitationsSchema>;

export const NO_CITATIONS: Citations = { sources: [], unverifiedLinks: [], unverifiedPrices: [] };

/** A search on the web with what was found: it can be read again without searching again. */
export const SearchSchema = z.object({
  id: IdSchema,
  query: z.string(),
  answer: z.string(),
  sources: z.array(SourceSchema),
  conversationId: IdSchema.nullable(),
  createdAt: TimestampSchema,
});
export type Search = z.infer<typeof SearchSchema>;
