import { defineTool, type Tool, type ToolContext, type ToolOptions } from '@jarvis/agent-sdk';
import type { ToolServices } from './services';

export { say } from '../core/language';

export type JarvisTool = Tool<ToolServices>;

/** `defineTool` with the services of this server, so that only the input type is inferred. */
export function tool<Input extends Record<string, unknown>>(
  options: ToolOptions<Input, ToolServices>,
): JarvisTool {
  return defineTool<Input, ToolServices>(options);
}

/**
 * What is written beside an appointment or a to-do can be anything, even a code. Whoever has not been
 * recognised is told only that it is there, unless the user has chosen otherwise.
 */
export async function discretion({
  services,
  userId,
  unrecognized,
}: ToolContext<ToolServices>): Promise<(words: string) => string | undefined> {
  const tellsAll = !unrecognized || (await services.permissions.snapshot(userId)).tellsAll;
  return (words) => (tellsAll || !words ? words || undefined : "c'è, ma si legge solo nell'app");
}

/** `2026-03-29T09:30` as shown in a confirmation. */
export function showTime(value: string): string {
  return value.replace('T', ' ');
}
