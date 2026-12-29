import { DEFAULT_SETTINGS } from '@jarvis/types';
import { describe, expect, it } from 'vitest';
import { isQuietTime, wantsNotice } from '../src';

describe('quiet hours', () => {
  const at = (iso: string, start: string, end: string, enabled = true) =>
    isQuietTime({ enabled, start, end }, new Date(iso), 'Europe/Rome');

  it('follow the clock of the user, also across midnight', () => {
    expect(at('2026-01-10T21:30:00Z', '22:00', '07:00')).toBe(true);
    expect(at('2026-01-10T20:59:00Z', '22:00', '07:00')).toBe(false);
    expect(at('2026-01-11T05:59:00Z', '22:00', '07:00')).toBe(true);
    expect(at('2026-01-11T06:00:00Z', '22:00', '07:00')).toBe(false);
    // In summer Rome is two hours ahead.
    expect(at('2026-07-10T20:00:00Z', '22:00', '07:00')).toBe(true);
    expect(at('2026-01-10T12:30:00Z', '13:00', '15:00')).toBe(true);
  });

  it('do nothing when they are off or empty', () => {
    expect(at('2026-01-10T23:00:00Z', '22:00', '07:00', false)).toBe(false);
    expect(at('2026-01-10T23:00:00Z', '08:00', '08:00')).toBe(false);
  });
});

it('a kind of notice that is switched off is not wanted, with those that go with it', () => {
  const settings = { ...DEFAULT_SETTINGS.notifications, goals: false };
  expect(wantsNotice(settings, 'goal')).toBe(false);
  expect(wantsNotice(settings, 'computer')).toBe(false);
  expect(wantsNotice(settings, 'reminder')).toBe(true);
  // Without this one a request that the user is waiting for could not be completed.
  expect(wantsNotice({ ...settings, approvals: false }, 'device_command')).toBe(true);
});
