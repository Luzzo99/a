import { z } from 'zod';

export const MAX_CHART_SERIES = 4;
/** More bars than these no longer fit in a look: they are a table. */
export const MAX_CHART_BARS = 20;

/**
 * A chart that JARVIS puts in an answer, as a block of code whose language is `chart`. Written by a
 * model, so it is checked before it is drawn: a chart that is not right would be a false statement.
 */
export const ChartSchema = z
  .object({
    /** Quantities to compare, or something that changes over time. */
    type: z.enum(['bar', 'line']),
    title: z.string().trim().max(120).default(''),
    /** Written after the values, for example `€` or `%`. */
    unit: z.string().trim().max(12).default(''),
    labels: z.array(z.coerce.string().trim().max(80)).min(1).max(400),
    series: z
      .array(
        z.object({
          name: z.coerce.string().trim().max(60).default(''),
          values: z.array(z.number().nullable()),
        }),
      )
      .min(1)
      .max(MAX_CHART_SERIES),
  })
  .refine(({ labels, series }) => series.every(({ values }) => values.length === labels.length), {
    message: 'Every series needs one value for each label',
  })
  .refine(({ series }) => series.some(({ values }) => values.some((value) => value !== null)), {
    message: 'There is nothing to draw',
  })
  .refine(({ type, labels }) => type === 'line' || labels.length <= MAX_CHART_BARS, {
    message: 'Too many bars',
  })
  .refine(({ type, labels }) => type === 'bar' || labels.length > 1, {
    message: 'One point makes no line',
  });
export type Chart = z.infer<typeof ChartSchema>;

/** Null when the text does not describe a chart that can be drawn. */
export function parseChart(text: string): Chart | null {
  try {
    return ChartSchema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}
