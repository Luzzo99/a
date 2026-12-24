import { describe, expect, it } from 'vitest';
import { dayOf, formatLocal, parseUserTime } from '../../src/core/time';

const ROME = 'Europe/Rome';
const iso = (value: string, zone = ROME) => parseUserTime(value, zone).toISOString();

describe('parseUserTime', () => {
  it('reads wall clock times in the zone of the user, in winter and in summer', () => {
    expect(iso('2026-01-15T09:00')).toBe('2026-01-15T08:00:00.000Z');
    expect(iso('2026-07-15 09:00')).toBe('2026-07-15T07:00:00.000Z');
    expect(iso('2026-07-15')).toBe('2026-07-14T22:00:00.000Z');
    expect(iso('2026-01-15T09:00', 'America/New_York')).toBe('2026-01-15T14:00:00.000Z');
    expect(iso('2026-01-15T09:00', 'Asia/Kolkata')).toBe('2026-01-15T03:30:00.000Z');
  });

  it('respects an explicit offset', () => {
    expect(iso('2026-01-15T09:00:00Z')).toBe('2026-01-15T09:00:00.000Z');
    expect(iso('2026-01-15T09:00:00+05:30')).toBe('2026-01-15T03:30:00.000Z');
  });

  it('handles the days when the clock changes', () => {
    expect(iso('2026-03-29T01:59')).toBe('2026-03-29T00:59:00.000Z');
    expect(iso('2026-03-29T03:00')).toBe('2026-03-29T01:00:00.000Z');
    expect(iso('2026-10-25T04:00')).toBe('2026-10-25T03:00:00.000Z');
    // 02:30 does not exist on this night: any answer must be within one hour.
    const missing = parseUserTime('2026-03-29T02:30', ROME).getTime();
    expect(Math.abs(missing - Date.parse('2026-03-29T01:00:00Z'))).toBeLessThanOrEqual(3_600_000);
  });

  it.each([
    'domani',
    '2026-02-30T10:00',
    '2026-13-01',
    '2026-01-01T25:00',
    '',
    // Years that a database or a calendar cannot write.
    '0000-01-01',
    '0026-01-01T10:00',
    '0000-01-01T00:00:00Z',
    '9999-12-31T23:59:59-23:59',
  ])('refuses %j', (value) => {
    expect(() => parseUserTime(value, ROME)).toThrow(/Data non valida/);
  });
});

describe('local days', () => {
  it('uses the calendar of the user', () => {
    const instant = new Date('2026-01-31T23:30:00Z');
    expect(dayOf(instant, ROME)).toBe('2026-02-01');
    expect(dayOf(instant, 'America/New_York')).toBe('2026-01-31');
    expect(formatLocal(instant, ROME)).toBe('2026-02-01 00:30');
  });
});
