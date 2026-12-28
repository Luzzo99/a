import type { AutomationTrigger } from '@jarvis/types';
import { i18n } from '@/i18n';
import {
  defaultSchedule,
  describeNotice,
  describeTrigger,
  instantOf,
  toSchedule,
  toTrigger,
  wallClock,
} from '@/services/schedule';

const ROME = 'Europe/Rome';
const cron = (expression: string): AutomationTrigger => ({
  type: 'cron',
  expression,
  timezone: ROME,
});
beforeAll(() => i18n.changeLanguage('it'));

describe('a day and a time in a time zone', () => {
  it.each([
    ['2026-01-15', '09:30', ROME, '2026-01-15T08:30:00.000Z'],
    ['2026-07-15', '09:30', ROME, '2026-07-15T07:30:00.000Z'],
    // The clocks change during these nights.
    ['2026-03-29', '01:30', ROME, '2026-03-29T00:30:00.000Z'],
    ['2026-03-29', '03:30', ROME, '2026-03-29T01:30:00.000Z'],
    ['2026-10-25', '08:00', ROME, '2026-10-25T07:00:00.000Z'],
    ['2026-07-01', '00:00', 'America/New_York', '2026-07-01T04:00:00.000Z'],
    ['2026-07-01', '23:45', 'Asia/Kolkata', '2026-07-01T18:15:00.000Z'],
  ])('%s %s in %s is %s', (day, time, zone, instant) => {
    expect(instantOf(day, time, zone).toISOString()).toBe(instant);
    expect(wallClock(instant, zone)).toBe(`${day}T${time}`);
  });

  it('proposes the next full hour, on the next day when it is late', () => {
    expect(defaultSchedule(ROME, Date.parse('2026-05-31T21:40:00Z'))).toMatchObject({
      day: '2026-06-01',
      time: '00:00',
      repeat: 'once',
    });
  });
});

describe('a schedule', () => {
  it.each([
    ['30 8 * * *', { repeat: 'daily', time: '08:30' }],
    ['0 9 * * 1,3,5', { repeat: 'weekly', time: '09:00', weekdays: [1, 3, 5] }],
    ['15 18 7 * *', { repeat: 'monthly', time: '18:15', monthDay: 7 }],
  ])('%s can be composed by hand and read again', (expression, expected) => {
    const schedule = toSchedule(cron(expression), ROME);
    expect(schedule).toMatchObject(expected);
    expect(toTrigger(schedule, ROME)).toEqual(cron(expression));
  });

  it.each([
    ['0 9 * * 1-5', [1, 2, 3, 4, 5]],
    // Sunday has two names.
    ['0 9 * * 7', [0]],
    ['0 9 * * 5-7', [0, 5, 6]],
  ])('%s means the days %j', (expression, weekdays) => {
    expect(toSchedule(cron(expression), ROME)).toMatchObject({ repeat: 'weekly', weekdays });
  });

  it.each(['*/15 * * * *', '0 9,18 * * *', '0 9 1 1 *', '0 9 1 * 1', '0 9 * * mon'])(
    '%s stays as JARVIS wrote it',
    (expression) => {
      const schedule = toSchedule(cron(expression), ROME);
      expect(schedule).toMatchObject({ repeat: 'custom', expression });
      expect(toTrigger(schedule, ROME)).toEqual(cron(expression));
    },
  );

  it('for a single time keeps the minute chosen', () => {
    const trigger: AutomationTrigger = { type: 'once', at: '2026-07-15T07:30:00.000Z' };
    expect(toTrigger(toSchedule(trigger, ROME), ROME)).toEqual(trigger);
  });

  it('is described with words', () => {
    expect(describeTrigger(cron('30 8 * * *'))).toMatch(/ogni giorno.*08:30/i);
    expect(describeTrigger(cron('0 9 * * 1,3'))).toMatch(/lun.*mer.*09:00/i);
    expect(describeTrigger({ type: 'webhook' })).toBeTruthy();
  });
});

it.each([
  [null, false, 'Nessuno'],
  [0, false, 'All’inizio'],
  [1, false, '1 minuto prima'],
  [45, false, '45 minuti prima'],
  [120, false, '2 ore prima'],
  [1_440, false, '1 giorno prima'],
  [-480, true, 'Quel giorno alle 08:00'],
  [0, true, 'Quel giorno alle 00:00'],
  [240, true, 'Il giorno prima alle 20:00'],
  [960, true, 'Il giorno prima alle 08:00'],
  [1_440, true, 'Il giorno prima alle 00:00'],
  [9_600, true, '7 giorni prima alle 08:00'],
])('%s minutes before, whole day %s: %s', (minutes, allDay, words) => {
  expect(describeNotice(minutes, allDay)).toBe(words);
});
