import { parseModelJson, prepareSchema, type ToolSpec } from '@jarvis/ai-engine';
import type { Logger } from '@jarvis/shared';
import type { IntegrationProvider, Locale, Scope, ToolRisk } from '@jarvis/types';
import type { z } from 'zod';

export interface ToolContext<Services> {
  userId: string;
  runId: string;
  callId: string;
  agentId: string;
  conversationId: string | null;
  locale: Locale;
  timezone: string;
  now: Date;
  /** The run has read third-party text: what the tool writes may come from there. */
  tainted: boolean;
  signal: AbortSignal;
  logger: Logger;
  services: Services;
}

export interface ToolOutput {
  /** Text, or a value that is serialised to JSON for the model. */
  content: unknown;
  /** Where third-party content came from. Defaults to the tool name. */
  source?: string;
  /** Overrides `untrustedOutput` when only some results contain third-party text. */
  untrusted?: boolean;
}

export interface ToolOptions<Input, Services> {
  /** Letters, digits and underscores: providers reject anything else. */
  name: string;
  title: Record<Locale, string>;
  /** Written for the model: what the tool does and when to use it. */
  description: string;
  input: z.ZodType<Input>;
  /** Highest risk the tool can reach. Shown to the user in the permissions screen. */
  risk: ToolRisk;
  /** Risk of one specific call, when some calls are safer than others. */
  riskOf?: (input: Input) => ToolRisk;
  scopes?: Scope[];
  /** Integration that must be connected before the tool can run. */
  provider?: IntegrationProvider;
  /** The output contains text written by third parties. */
  untrustedOutput?: boolean;
  /** Writes text that later runs will trust as the user's own: memories, automations, goals. */
  trustedWrite?: boolean;
  /** URLs the call would contact, checked against the ones seen during the run. */
  urls?: (input: Input) => string[];
  timeoutMs?: number;
  /** One sentence shown to the user when asking for approval. It must state the real effect. */
  summarize: (input: Input, locale: Locale) => string;
  execute: (input: Input, context: ToolContext<Services>) => Promise<ToolOutput>;
}

export interface PreparedCall<Services> {
  args: Record<string, unknown>;
  risk: ToolRisk;
  urls: string[];
  summarize(locale: Locale): string;
  execute(context: ToolContext<Services>): Promise<ToolOutput>;
}

/** A tool with its input type erased, so that different tools can live in the same registry. */
export interface Tool<Services> {
  readonly name: string;
  readonly title: Record<Locale, string>;
  readonly description: string;
  readonly risk: ToolRisk;
  readonly scopes: readonly Scope[];
  readonly provider: IntegrationProvider | null;
  readonly untrustedOutput: boolean;
  readonly trustedWrite: boolean;
  readonly timeoutMs: number;
  readonly spec: ToolSpec;
  /** Validates the arguments written by the model. */
  prepare(
    rawArguments: string,
  ): { ok: true; call: PreparedCall<Services> } | { ok: false; issues: string };
}

const DEFAULT_TIMEOUT_MS = 30_000;

export function defineTool<Input extends Record<string, unknown>, Services>(
  options: ToolOptions<Input, Services>,
): Tool<Services> {
  if (!/^[a-z][a-z0-9_]{1,63}$/.test(options.name)) {
    throw new Error(`Invalid tool name: ${options.name}`);
  }
  const { schema, strict } = prepareSchema(options.input);
  return {
    name: options.name,
    title: options.title,
    description: options.description,
    risk: options.risk,
    scopes: options.scopes ?? [],
    provider: options.provider ?? null,
    untrustedOutput: options.untrustedOutput ?? false,
    trustedWrite: options.trustedWrite ?? false,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    spec: { name: options.name, description: options.description, parameters: schema, strict },
    prepare(rawArguments) {
      const parsed = parseModelJson(options.input, rawArguments);
      if (!parsed.ok) return parsed;
      const input = parsed.value;
      return {
        ok: true,
        call: {
          args: input,
          risk: options.riskOf?.(input) ?? options.risk,
          urls: options.urls?.(input) ?? [],
          summarize: (locale) => options.summarize(input, locale),
          execute: (context) => options.execute(input, context),
        },
      };
    },
  };
}
