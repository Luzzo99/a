import { describe, expect, it } from 'vitest';
import { formatLocal, parseUserTime } from '../../src/core/time';
import {
  isOver,
  noticesAfter,
  occurrenceAt,
  occurrencesBetween,
  type Timing,
} from '../../src/orchestrator/recurrence';

const ROME = 'Europe/Rome';
const at = (text: string, timezone = ROME) => parseUserTime(text, timezone);

const timing = (start: string, end: string, rest: Partial<Timing> = {}): Timing => {
  const timezone = rest.timezone ?? ROME;
  return {
    startsAt: at(start, timezone),
    endsAt: at(end, timezone),
    allDay: false,
    timezone,
    repeat: null,
    repeatUntil: null,
    skipped: [],
    ...rest,
  };
};

const days = (value: Timing, from: string, to: string) =>
  occurrencesBetween(value, at(from), at(to)).map(({ day }) => day);
const hours = (value: Timing, from: string, to: string) =>
  occurrencesBetween(value, at(from), at(to)).map(
    ({ startsAt, endsAt }) => `${formatLocal(startsAt, ROME)} – ${formatLocal(endsAt, ROME)}`,
  );

describe('the times of an appointment', () => {
  it('is one alone when it does not repeat, even if only a part of it is in the period', () => {
    const night = timing('2026-12-28T22:00', '2026-12-29T02:00');
    expect(days(night, '2026-12-28', '2026-12-29')).toEqual(['2026-12-28']);
    expect(days(night, '2026-12-29', '2026-12-30')).toEqual(['2026-12-28']);
    expect(days(night, '2026-12-30', '2026-12-31')).toEqual([]);
    // What ends when the period begins is over.
    expect(days(night, '2026-12-29T02:00', '2026-12-30')).toEqual([]);
  });

  it('keeps the hour of the clock when daylight saving begins and ends', () => {
    const lesson = timing('2026-03-27T09:00', '2026-03-27T10:30', { repeat: 'daily' });
    expect(hours(lesson, '2026-03-28', '2026-03-31')).toEqual([
      '2026-03-28 09:00 – 2026-03-28 10:30',
      '2026-03-29 09:00 – 2026-03-29 10:30',
      '2026-03-30 09:00 – 2026-03-30 10:30',
    ]);
    const autumn = occurrencesBetween(lesson, at('2026-10-24'), at('2026-10-27'));
    expect(autumn.map(({ startsAt }) => startsAt.toISOString())).toEqual([
      '2026-10-24T07:00:00.000Z',
      '2026-10-25T08:00:00.000Z',
      '2026-10-26T08:00:00.000Z',
    ]);
  });

  it('follows each rule', () => {
    const from = (repeat: Timing['repeat'], start = '2026-12-28T09:00') =>
      timing(start, `${start.slice(0, 10)}T10:00`, { repeat });
    expect(days(from('weekdays'), '2026-12-28', '2027-01-06')).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-04',
      '2027-01-05',
    ]);
    expect(days(from('weekly'), '2027-01-01', '2027-02-01')).toEqual([
      '2027-01-04',
      '2027-01-11',
      '2027-01-18',
      '2027-01-25',
    ]);
    // The day comes back in the months that have it.
    expect(days(from('monthly', '2026-12-31T09:00'), '2027-01-01', '2027-06-01')).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
      '2027-05-31',
    ]);
    expect(days(from('yearly', '2024-02-29T09:00'), '2025-01-01', '2028-12-31')).toEqual([
      '2025-02-28',
      '2026-02-28',
      '2027-02-28',
      '2028-02-29',
    ]);
  });

  it('are found far from the first one, and before it there are none', () => {
    const birthday = timing('1990-05-04', '1990-05-05', { allDay: true, repeat: 'yearly' });
    expect(days(birthday, '2026-05-01', '2026-06-01')).toEqual(['2026-05-04']);
    expect(days(birthday, '1989-01-01', '1990-01-01')).toEqual([]);
    const monthly = timing('2001-01-31T09:00', '2001-01-31T10:00', { repeat: 'monthly' });
    expect(days(monthly, '2026-02-01', '2026-03-01')).toEqual(['2026-02-28']);
  });

  it('stop at the last day, and leave out those taken away', () => {
    const gym = timing('2026-12-28T18:00', '2026-12-28T19:00', {
      repeat: 'daily',
      repeatUntil: '2026-12-31',
      skipped: ['2026-12-29'],
    });
    expect(days(gym, '2026-12-01', '2027-02-01')).toEqual([
      '2026-12-28',
      '2026-12-30',
      '2026-12-31',
    ]);
    expect(occurrenceAt(gym, '2026-12-29')).toBeNull();
    expect(occurrenceAt(gym, '2027-01-01')).toBeNull();
    expect(occurrenceAt(gym, '2026-12-30')?.startsAt).toEqual(at('2026-12-30T18:00'));
    expect(isOver(gym)).toBe(false);
    const all = ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31'];
    expect(isOver({ ...gym, skipped: all })).toBe(true);
  });

  it('come to an end in the years that a calendar cannot write', () => {
    const forever = timing('2026-12-28T18:00', '2026-12-28T19:00', { repeat: 'weekdays' });
    expect(occurrenceAt(forever, '9999-12-31')).toBeNull();
    expect(occurrenceAt({ ...forever, repeatUntil: '9999-12-31' }, '9999-12-31')).toBeNull();
    expect(occurrenceAt(forever, '0001-01-01')).toBeNull();
  });
});

describe('the notices', () => {
  const next = (value: Timing & { noticeMinutes: number | null }, after: string, count = 1) => {
    const found: string[] = [];
    for (const notice of noticesAfter(value, at(after))) {
      found.push(formatLocal(notice.at, ROME));
      if (found.length === count) break;
    }
    return found;
  };

  it('come before each time', () => {
    const visit = {
      ...timing('2026-12-28T09:00', '2026-12-28T10:00', { repeat: 'weekly' }),
      noticeMinutes: 30,
    };
    expect(next(visit, '2026-12-28T08:00', 2)).toEqual(['2026-12-28 08:30', '2027-01-04 08:30']);
    // The first one has passed.
    expect(next(visit, '2026-12-28T08:30')).toEqual(['2027-01-04 08:30']);
    expect(next({ ...visit, noticeMinutes: null }, '2026-12-28T08:00')).toEqual([]);
    expect(next({ ...visit, repeat: null }, '2026-12-28T08:30')).toEqual([]);
  });

  it('days before, and in the morning of a whole day', () => {
    const party = {
      ...timing('2027-03-28', '2027-03-29', { allDay: true }),
      noticeMinutes: 7 * 1_440,
    };
    expect(next(party, '2026-12-28')).toEqual(['2027-03-21 00:00']);
    // Daylight saving begins that night: eight is eight all the same.
    expect(next({ ...party, noticeMinutes: -480 }, '2026-12-28')).toEqual(['2027-03-28 08:00']);
    expect(next({ ...party, noticeMinutes: -480 }, '2027-03-28T07:59')).toEqual([
      '2027-03-28 08:00',
    ]);
    expect(next({ ...party, noticeMinutes: -480 }, '2027-03-28T08:00')).toEqual([]);
  });
});
