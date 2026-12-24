import { z } from 'zod';
import type { JsonSchema } from './model';

/** Formats the strict mode of the provider accepts. The others are checked only by Zod. */
const SUPPORTED_FORMATS = new Set([
  'date-time',
  'time',
  'date',
  'duration',
  'email',
  'hostname',
  'ipv4',
  'ipv6',
  'uuid',
]);

const KEPT_KEYWORDS = new Set([
  'type',
  'description',
  'enum',
  'multipleOf',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'minItems',
  'maxItems',
]);

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function optionsOf(schema: Record<string, unknown>): unknown[] | null {
  const options = schema.anyOf ?? schema.oneOf;
  return Array.isArray(options) ? (options as unknown[]) : null;
}

function acceptsNull(schema: Record<string, unknown>): boolean {
  if (schema.type === 'null') return true;
  if (Array.isArray(schema.type) && schema.type.includes('null')) return true;
  return optionsOf(schema)?.some((option) => isObject(option) && acceptsNull(option)) ?? false;
}

class NotStrictError extends Error {}

function toStrict(schema: unknown): JsonSchema {
  if (!isObject(schema) || Object.keys(schema).length === 0) throw new NotStrictError();
  const options = optionsOf(schema);
  if (options) {
    return {
      ...(schema.description ? { description: schema.description } : {}),
      anyOf: options.map(toStrict),
    };
  }
  if ('allOf' in schema || '$ref' in schema) throw new NotStrictError();

  const result: JsonSchema = {};
  for (const [key, value] of Object.entries(schema)) {
    if (KEPT_KEYWORDS.has(key)) result[key] = value;
  }
  if ('const' in schema) result.enum = [schema.const];
  if (typeof schema.format === 'string' && SUPPORTED_FORMATS.has(schema.format)) {
    result.format = schema.format;
  }
  // Zod writes the safe-integer range on every integer: it is noise for the model.
  if (typeof schema.minimum === 'number' && schema.minimum !== Number.MIN_SAFE_INTEGER) {
    result.minimum = schema.minimum;
  }
  if (typeof schema.maximum === 'number' && schema.maximum !== Number.MAX_SAFE_INTEGER) {
    result.maximum = schema.maximum;
  }
  if (schema.type === 'array') result.items = toStrict(schema.items);
  if (schema.type === 'object') {
    // Open-ended maps cannot be described in strict mode.
    if (isObject(schema.additionalProperties)) throw new NotStrictError();
    const properties = isObject(schema.properties) ? schema.properties : {};
    const required = new Set(Array.isArray(schema.required) ? (schema.required as string[]) : []);
    result.properties = Object.fromEntries(
      Object.entries(properties).map(([key, value]) => {
        const property = toStrict(value);
        // Strict mode wants every property listed as required: optional ones become nullable.
        const optional = !required.has(key) && isObject(value) && !acceptsNull(value);
        return [key, optional ? { anyOf: [property, { type: 'null' }] } : property];
      }),
    );
    result.required = Object.keys(properties);
    result.additionalProperties = false;
  }
  return result;
}

export interface PreparedSchema {
  schema: JsonSchema;
  strict: boolean;
}

function rawJsonSchema(schema: z.ZodType): JsonSchema {
  const { $schema: _dialect, ...rest } = z.toJSONSchema(schema, {
    io: 'input',
    unrepresentable: 'any',
  }) as JsonSchema;
  return rest;
}

const preparedCache = new WeakMap<z.ZodType, PreparedSchema>();

/** Converts a Zod schema to JSON Schema, in the provider's strict dialect whenever possible. */
export function prepareSchema(schema: z.ZodType): PreparedSchema {
  const cached = preparedCache.get(schema);
  if (cached) return cached;
  const raw = rawJsonSchema(schema);
  let prepared: PreparedSchema;
  try {
    prepared = { schema: toStrict(raw), strict: raw.type === 'object' };
  } catch (error) {
    if (!(error instanceof NotStrictError)) throw error;
    prepared = { schema: raw, strict: false };
  }
  preparedCache.set(schema, prepared);
  return prepared;
}

function matchesShape(value: Record<string, unknown>, schema: Record<string, unknown>): boolean {
  if (schema.type !== 'object' || !isObject(schema.properties)) return false;
  return Object.entries(schema.properties).every(
    ([key, property]) =>
      !isObject(property) || !('const' in property) || property.const === value[key],
  );
}

/** Undoes the "optional becomes nullable" step of strict mode, so Zod sees missing keys again. */
function dropOptionalNulls(value: unknown, schema: unknown): unknown {
  if (!isObject(schema)) return value;
  if (Array.isArray(value)) return value.map((item) => dropOptionalNulls(item, schema.items));
  if (!isObject(value)) return value;

  const options = optionsOf(schema);
  if (options) {
    const option = options.find(
      (candidate) => isObject(candidate) && matchesShape(value, candidate),
    );
    return option ? dropOptionalNulls(value, option) : value;
  }
  if (!isObject(schema.properties)) return value;
  const required = new Set(Array.isArray(schema.required) ? (schema.required as string[]) : []);
  const result: Record<string, unknown> = {};
  for (const [key, current] of Object.entries(value)) {
    const property = schema.properties[key];
    const isPadding =
      current === null && !required.has(key) && isObject(property) && !acceptsNull(property);
    if (!isPadding) result[key] = dropOptionalNulls(current, property);
  }
  return result;
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; issues: string };

/** Parses and validates JSON written by a model. Issues are phrased so the model can fix them. */
export function parseModelJson<T>(schema: z.ZodType<T>, json: string): ParseResult<T> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json.trim() === '' ? '{}' : json);
  } catch {
    return { ok: false, issues: 'Il testo non è JSON valido.' };
  }
  const result = schema.safeParse(dropOptionalNulls(parsed, rawJsonSchema(schema)));
  if (result.success) return { ok: true, value: result.data };
  return {
    ok: false,
    issues: result.error.issues
      .slice(0, 8)
      .map((issue) => `${issue.path.join('.') || '(radice)'}: ${issue.message}`)
      .join('; '),
  };
}
