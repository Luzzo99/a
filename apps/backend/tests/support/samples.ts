import { z } from 'zod';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface Schema {
  type?: string | string[];
  format?: string;
  const?: Json;
  enum?: Json[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  anyOf?: Schema[];
  oneOf?: Schema[];
  minimum?: number;
  minLength?: number;
  pattern?: string;
}

/** Texts with a meaning that their schema does not tell. */
const KNOWN: Record<string, string> = {
  email: 'prova@example.com',
  url: 'https://example.com',
  objective: 'Organizza la prossima settimana',
  timezone: 'Europe/Rome',
  expression: '0 8 * * *',
  at: '2030-01-10T10:00',
  due: '2030-01-10T10:00',
  start: '2030-01-10T10:00',
  end: '2030-01-10T11:00',
  dateTime: '2030-01-10T10:00',
};
const FORMATS: Record<string, () => string> = {
  uuid: () => crypto.randomUUID(),
  date: () => '2026-01-10',
  'date-time': () => new Date(Date.now() + 86_400_000).toISOString(),
  uri: () => 'https://example.com',
};
/** The first one that follows the pattern of the schema is taken. */
const TEXTS = ['prova', 'a@example.com', 'EUR', '08:00', 'light.salotto', 'v=0\r\n', '1'];

/** A value that the schema accepts, with all its optional parts. */
export function sampleOf(schema: z.ZodType): Json {
  return sampleOfJson(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Schema);
}

/**
 * The same for a JSON Schema, such as the one of the arguments of a tool. With `bare`, the parts
 * that can be null are.
 */
export function sampleOfJson(schema: Schema, { name = '', bare = false } = {}): Json {
  if (schema.const !== undefined) return schema.const;
  if (schema.enum) return schema.enum[0] ?? null;
  const choices = schema.anyOf ?? schema.oneOf;
  if (choices?.[0]) {
    if (bare && choices.some(({ type }) => type === 'null')) return null;
    return sampleOfJson(choices[0], { name, bare });
  }
  switch (typeof schema.type === 'object' ? schema.type[0] : schema.type) {
    case 'object':
      return Object.fromEntries(
        Object.entries(schema.properties ?? {}).map(([key, part]) => [
          key,
          sampleOfJson(part, { name: key, bare }),
        ]),
      );
    case 'array':
      return schema.items ? [sampleOfJson(schema.items, { name, bare })] : [];
    case 'string': {
      const made = FORMATS[schema.format ?? '']?.();
      if (made) return made;
      if (schema.pattern) {
        const pattern = new RegExp(schema.pattern);
        return TEXTS.find((text) => pattern.test(text)) ?? '';
      }
      return KNOWN[name] ?? 'prova '.repeat(Math.ceil((schema.minLength ?? 1) / 5)).trim();
    }
    case 'integer':
    case 'number':
      return Math.max(1, schema.minimum ?? 1);
    case 'boolean':
      return true;
    default:
      return 'prova';
  }
}

/** What a client, a model or a document made on purpose can put in place of a value. */
const HOSTILE: Json[] = [
  '',
  ' \n\t ',
  '\0',
  'a\0b',
  'a\ud800b',
  '\udc00\ud800',
  '\u202eotseuq iggeL\u202c\u200b',
  '👩‍👩‍👧‍👦🇮🇹'.repeat(40),
  "'; drop table users; --",
  '%_\\',
  '\\u0000 \\',
  '<script>alert(1)</script>',
  '../../../../etc/passwd',
  'x'.repeat(30_000),
  '-'.repeat(3_000),
  '9'.repeat(400),
  '1e999',
  '__proto__',
  // Dates that a calendar accepts and a database may not.
  '0000-01-01',
  '9999-12-31',
  '0000-01-01T00:00:00Z',
  '9999-12-31T23:59:59.999-23:59',
  '2026-02-30T25:61:00Z',
  0,
  -1,
  1.5,
  2 ** 31,
  2 ** 53,
  1e308,
  true,
  null,
  [],
  {},
  ['a\0b', null, [[[]]]],
  { __proto__: 1, constructor: { prototype: {} }, 'a\0b': '\ud800' },
];

export interface Attempt {
  /** Which part was replaced, and with what. */
  title: string;
  value: Json;
}

/** The sample with each of its values replaced, one at a time, by the hostile ones. */
export function* hostileVariants(value: Json, at = ''): Generator<Attempt> {
  for (const hostile of HOSTILE) {
    yield { title: `${at || 'all'} = ${JSON.stringify(hostile).slice(0, 60)}`, value: hostile };
  }
  if (value === null || typeof value !== 'object') return;
  for (const [key, part] of Object.entries(value)) {
    for (const attempt of hostileVariants(part, `${at}/${key}`)) {
      const copy = Array.isArray(value) ? [...value] : { ...value };
      (copy as Record<string, Json>)[key] = attempt.value;
      yield { title: attempt.title, value: copy };
    }
  }
}
