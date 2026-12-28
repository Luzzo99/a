import { z } from 'zod';

/** A moment, as the user would say it. */
export const TimeField = z
  .string()
  .max(40)
  .describe("Data e ora locali dell'utente, AAAA-MM-GGThh:mm, per esempio 2026-03-29T09:30");

export const DayField = z.iso.date().describe('Giorno, AAAA-MM-GG');
