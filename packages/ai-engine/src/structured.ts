import { AppError } from '@jarvis/shared';
import type { z } from 'zod';
import {
  addUsage,
  ZERO_USAGE,
  type ChatModel,
  type GenerateRequest,
  type ModelMessage,
  type Usage,
} from './model';
import { parseModelJson, prepareSchema } from './schema';

export interface GenerateObjectRequest<T> extends Omit<
  GenerateRequest,
  'output' | 'tools' | 'toolChoice' | 'messages'
> {
  name: string;
  schema: z.ZodType<T>;
  prompt: string;
  /** Extra check run after the schema. Returns what is wrong, or null. */
  validate?: (value: T) => string | null;
  attempts?: number;
}

/** Asks the model for JSON matching a schema, sending validation errors back until it is valid. */
export async function generateObject<T>(
  model: ChatModel,
  request: GenerateObjectRequest<T>,
): Promise<{ value: T; usage: Usage }> {
  const { name, schema, prompt, validate, attempts = 2, ...rest } = request;
  const messages: ModelMessage[] = [{ role: 'user', content: prompt }];
  let usage = ZERO_USAGE;
  let lastIssue = '';

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const result = await model.generate({
      ...rest,
      messages,
      output: { name, ...prepareSchema(schema) },
    });
    usage = addUsage(usage, result.usage);
    if (result.finish === 'refusal') {
      throw new AppError('ai_refused', 'Il modello ha rifiutato la richiesta');
    }
    const parsed = parseModelJson(schema, result.text);
    const issue = parsed.ok ? (validate?.(parsed.value) ?? null) : parsed.issues;
    if (parsed.ok && issue === null) return { value: parsed.value, usage };

    lastIssue = issue ?? '';
    messages.push(
      { role: 'assistant', content: result.text || '(vuoto)' },
      {
        role: 'user',
        content: `La risposta non è valida: ${lastIssue}\nCorreggila e restituisci solo il JSON.`,
      },
    );
  }
  throw new AppError('ai_invalid_output', 'Il modello non ha prodotto un risultato valido', {
    details: { schema: name, issue: lastIssue },
  });
}
