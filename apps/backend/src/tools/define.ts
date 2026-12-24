import { defineTool, type Tool, type ToolOptions } from '@jarvis/agent-sdk';
import type { Locale } from '@jarvis/types';
import type { ToolServices } from './services';

export type JarvisTool = Tool<ToolServices>;

/** `defineTool` with the services of this server, so that only the input type is inferred. */
export function tool<Input extends Record<string, unknown>>(
  options: ToolOptions<Input, ToolServices>,
): JarvisTool {
  return defineTool<Input, ToolServices>(options);
}

export function say(locale: Locale, it: string, en: string): string {
  return locale === 'it' ? it : en;
}

/** `2026-03-29T09:30` as shown in a confirmation. */
export function showTime(value: string): string {
  return value.replace('T', ' ');
}
