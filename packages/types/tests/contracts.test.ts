import { describe, expect, it } from 'vitest';
import {
  AutomationTriggerSchema,
  DashboardLayoutSchema,
  DEFAULT_SETTINGS,
  EmailSchema,
  PageQuerySchema,
  RegisterRequestSchema,
  RunEventSchema,
  TimezoneSchema,
  UserSettingsSchema,
} from '../src';

const ID = '7b1f0f5e-3c67-4b8e-9d4c-1f2a3b4c5d6e';

describe('API contracts', () => {
  it('normalises emails and rejects malformed ones', () => {
    expect(EmailSchema.parse('  Anna@Example.COM ')).toBe('anna@example.com');
    expect(EmailSchema.safeParse('anna@').success).toBe(false);
  });

  it('fills registration defaults', () => {
    const parsed = RegisterRequestSchema.parse({
      email: 'a@example.com',
      password: 'lunga abbastanza',
      displayName: 'Anna',
      device: { name: 'iPhone', platform: 'ios' },
    });
    expect(parsed).toMatchObject({ locale: 'it', timezone: 'Europe/Rome' });
  });

  it('has valid default settings listing every widget once', () => {
    expect(UserSettingsSchema.parse(DEFAULT_SETTINGS)).toEqual(DEFAULT_SETTINGS);
    expect(
      DashboardLayoutSchema.safeParse([
        { id: 'goals', visible: true },
        { id: 'goals', visible: false },
      ]).success,
    ).toBe(false);
  });

  it('validates time zones and triggers', () => {
    expect(TimezoneSchema.safeParse('Europe/Rome').success).toBe(true);
    expect(TimezoneSchema.safeParse('Marte/Olympus').success).toBe(false);
    expect(
      AutomationTriggerSchema.safeParse({ type: 'once', at: '2026-01-01T10:00:00+01:00' }).success,
    ).toBe(true);
    expect(AutomationTriggerSchema.safeParse({ type: 'once', at: 'domani' }).success).toBe(false);
  });

  it('coerces and limits pagination', () => {
    expect(PageQuerySchema.parse({ limit: '50' })).toEqual({ limit: 50 });
    expect(PageQuerySchema.safeParse({ limit: 1000 }).success).toBe(false);
  });

  it('discriminates run events', () => {
    expect(
      RunEventSchema.parse({ type: 'run.delta', runId: ID, offset: 0, text: 'ciao' }).type,
    ).toBe('run.delta');
    expect(RunEventSchema.safeParse({ type: 'run.delta', runId: ID }).success).toBe(false);
  });
});
