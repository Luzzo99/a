import { z } from 'zod';

export const IdSchema = z.uuid();

/**
 * ISO 8601 timestamp with offset, as produced by `Date.toISOString()`. The end of the year 9999, seen
 * from another time zone, falls in a year that no database can write.
 */
export const TimestampSchema = z.iso.datetime({ offset: true }).refine(
  (value) => {
    const year = new Date(value).getUTCFullYear();
    return year >= 1 && year <= 9999;
  },
  { error: 'Data non valida' },
);

/** Calendar date without time, `YYYY-MM-DD`. The year zero has never existed. */
export const DateSchema = z.iso
  .date()
  .refine((value) => !value.startsWith('0000'), { error: 'Data non valida' });

export const LocaleSchema = z.enum(['it', 'en']);
export type Locale = z.infer<typeof LocaleSchema>;

/** IANA time zone validated against the runtime's own database. */
export const TimezoneSchema = z
  .string()
  .min(1)
  .max(64)
  .refine(
    (value) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: value });
        return true;
      } catch {
        return false;
      }
    },
    { error: 'Fuso orario non valido' },
  );

export const PageQuerySchema = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type PageQuery = z.infer<typeof PageQuerySchema>;

export function pageOf<T extends z.ZodType>(item: T) {
  return z.object({ items: z.array(item), nextCursor: z.string().nullable() });
}
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export const ErrorCodeSchema = z.enum([
  'validation_error',
  'unauthenticated',
  'invalid_credentials',
  /** The password is right: a code is needed too. */
  'second_factor_required',
  'wrong_code',
  'session_revoked',
  'forbidden',
  'consent_required',
  /** The user has locked JARVIS. */
  'locked',
  'not_found',
  'conflict',
  'rate_limited',
  'quota_exceeded',
  'payload_too_large',
  'unsupported_media_type',
  'approval_expired',
  'integration_not_connected',
  'integration_not_configured',
  'integration_error',
  'ai_not_configured',
  'ai_unavailable',
  'ai_rate_limited',
  'ai_refused',
  'ai_invalid_output',
  'blocked_url',
  'timeout',
  'cancelled',
  'internal_error',
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ApiErrorBodySchema = z.object({
  error: z.object({
    code: ErrorCodeSchema,
    message: z.string(),
    requestId: z.string().optional(),
    details: z.unknown().optional(),
  }),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBodySchema>;
