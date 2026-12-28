import { describe, expect, it } from 'vitest';
import {
  AutomationTriggerSchema,
  DashboardLayoutSchema,
  DEFAULT_SETTINGS,
  EmailSchema,
  intentOf,
  MAX_ATTACHMENTS,
  PageQuerySchema,
  costOf,
  parseChart,
  parseOffers,
  RegisterRequestSchema,
  RunEventSchema,
  SendMessageRequestSchema,
  TimezoneSchema,
  UserSettingsSchema,
  type ToolActivityKind,
} from '../src';

const ID = '7b1f0f5e-3c67-4b8e-9d4c-1f2a3b4c5d6e';

describe('what was asked', () => {
  const of = (...kinds: (ToolActivityKind | [ToolActivityKind, string])[]) =>
    intentOf(
      kinds.map((kind) =>
        typeof kind === 'string' ? { kind } : { kind: kind[0], agentId: kind[1] },
      ),
    );

  it('is recognised by what is done to answer', () => {
    expect(of()).toBe('question');
    expect(of('read')).toBe('search');
    expect(of('search', 'search')).toBe('search');
    expect(of('action')).toBe('command');
    // Looking at the data before changing them is still a command.
    expect(of('read', 'action')).toBe('command');
    expect(of('search', 'action')).toBe('job');
    expect(of('action', 'action', 'action')).toBe('job');
    expect(of(['delegate', 'research'])).toBe('job');
  });

  it('does not depend on what the other agents do', () => {
    expect(of(['search', 'research'], 'action')).toBe('command');
  });

  it('is not guessed for what was stored without it', () => {
    expect(intentOf([{ kind: 'read' }, {}])).toBeNull();
  });
});

describe('charts', () => {
  const chart = (change: object = {}) =>
    parseChart(
      JSON.stringify({
        type: 'bar',
        labels: ['Casa', 'Auto'],
        series: [{ values: [800, null] }],
        ...change,
      }),
    );

  it('are read with what is missing filled in', () => {
    expect(chart()).toEqual({
      type: 'bar',
      title: '',
      unit: '',
      labels: ['Casa', 'Auto'],
      series: [{ name: '', values: [800, null] }],
    });
    // A year is easily written as a number.
    expect(chart({ labels: [2025, 2026] })?.labels).toEqual(['2025', '2026']);
  });

  it('are refused when they would say something false', () => {
    const five = Array.from({ length: 5 }, () => ({ values: [1, 2] }));
    for (const wrong of [
      { type: 'pie' },
      { series: [{ values: [1] }] },
      { series: [{ values: [null, null] }] },
      { series: [{ values: ['800', 2] }] },
      { series: five },
      { labels: Array.from({ length: 21 }, String), series: [{ values: Array(21).fill(1) }] },
      { type: 'line', labels: ['a'], series: [{ values: [1] }] },
    ]) {
      expect(chart(wrong), JSON.stringify(wrong)).toBeNull();
    }
    expect(parseChart('{"type":"bar",')).toBeNull();
  });
});

describe('prices', () => {
  const offer = (change: object = {}) => ({
    shop: 'Unieuro',
    price: 549,
    url: 'https://www.unieuro.it/p/1',
    ...change,
  });
  const compared = (offers: object[], change: object = {}) =>
    parseOffers(JSON.stringify({ product: 'Lavatrice', currency: 'eur', offers, ...change }));

  it('are read from the cheapest, with what is spent to receive the product', () => {
    const read = compared([
      offer({ shop: 'Uno', price: 100, shipping: 20 }),
      offer({ shop: 'Due', price: 110, note: 'Usato' }),
      offer({ shop: 'Tre', price: 105, shipping: 0 }),
    ]);
    expect(read).toMatchObject({ product: 'Lavatrice', currency: 'EUR' });
    expect(read?.offers.map((one) => [one.shop, costOf(one)])).toEqual([
      ['Tre', 105],
      ['Due', 110],
      ['Uno', 120],
    ]);
    // What the page does not tell is not said to be free.
    expect(read?.offers[1]).toEqual({
      ...offer({ shop: 'Due', price: 110 }),
      shipping: null,
      note: 'Usato',
    });
  });

  it('are refused when they would say something false', () => {
    for (const wrong of [
      offer({ price: 0 }),
      offer({ price: '549' }),
      offer({ price: null }),
      offer({ shipping: -1 }),
      offer({ url: 'unieuro.it' }),
      offer({ url: 'javascript:alert(1)' }),
      offer({ shop: ' ' }),
    ]) {
      expect(compared([wrong]), JSON.stringify(wrong)).toBeNull();
    }
    expect(compared([])).toBeNull();
    expect(compared(Array.from({ length: 13 }, () => offer()))).toBeNull();
    expect(compared([offer()], { currency: 'euro' })).toBeNull();
    expect(parseOffers('{"product":"Lavatrice",')).toBeNull();
  });
});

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

  it('wants something in a message, in words or attached', () => {
    const photo = { kind: 'image' as const, id: crypto.randomUUID() };
    const accepts = (body: object) => SendMessageRequestSchema.safeParse(body);
    expect(accepts({ content: ' Ciao ' }).data).toEqual({
      content: 'Ciao',
      attachments: [],
      correction: null,
      spoken: false,
      heard: null,
    });
    expect(accepts({ content: '', attachments: [photo] }).success).toBe(true);
    expect(accepts({ content: '  ' }).error?.issues).toMatchObject([
      { path: ['content'], message: 'Scrivi qualcosa o allega un file' },
    ]);
    const many = Array.from({ length: MAX_ATTACHMENTS + 1 }, () => photo);
    expect(accepts({ content: 'Ciao', attachments: many }).success).toBe(false);
  });

  it('takes a correction without words when its reason says enough', () => {
    const correcting = (reason: string, content = '') =>
      SendMessageRequestSchema.safeParse({ content, correction: { messageId: ID, reason } })
        .success;
    expect(correcting('too_long')).toBe(true);
    expect(correcting('other')).toBe(false);
    expect(correcting('other', 'Parla del gatto, non del cane')).toBe(true);
    expect(correcting('boh', 'Ciao')).toBe(false);
  });

  it('discriminates run events', () => {
    expect(
      RunEventSchema.parse({ type: 'run.delta', runId: ID, offset: 0, text: 'ciao' }).type,
    ).toBe('run.delta');
    expect(RunEventSchema.safeParse({ type: 'run.delta', runId: ID }).success).toBe(false);
  });
});
