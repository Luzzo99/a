/** Calendar days as texts such as `2026-05-31`, free of time zones. */

const DAY_MS = 86_400_000;
const numberOf = (day: string): number => Date.parse(`${day}T00:00:00Z`) / DAY_MS;

export function addDays(day: string, count: number): string {
  return new Date((numberOf(day) + count) * DAY_MS).toISOString().slice(0, 10);
}

/** The same day of another month, or the last one of a month that is shorter. */
export function addMonths(day: string, count: number): string {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  const last = new Date(Date.UTC(year, month + count, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + count, Math.min(date, last)))
    .toISOString()
    .slice(0, 10);
}

export const daysBetween = (from: string, to: string): number => numberOf(to) - numberOf(from);

/** From 0, Sunday, to 6. */
export const weekdayOf = (day: string): number => new Date(numberOf(day) * DAY_MS).getUTCDay();
