import { parseModelJson, prepareSchema, type ToolSpec } from '@jarvis/ai-engine';
import type { Logger } from '@jarvis/shared';
import type {
  Citations,
  IntegrationProvider,
  Locale,
  Scope,
  ToolActivity,
  ToolActivityKind,
  ToolRisk,
} from '@jarvis/types';
import type { z } from 'zod';

/**
 * Who is waiting for the answer. In the background nobody is, so a tool may take its time. In a
 * consultation it is another agent, which in turn is answering somebody.
 */
export type RunChannel = 'chat' | 'voice' | 'background' | 'consultation';

export interface ToolContext<Services> {
  userId: string;
  runId: string;
  callId: string;
  agentId: string;
  conversationId: string | null;
  channel: RunChannel;
  locale: Locale;
  timezone: string;
  now: Date;
  /** The run has read third-party text: what the tool writes may come from there. */
  tainted: boolean;
  /** Nobody knows who has asked: whoever is given a part of the work has the same limits. */
  unrecognized?: boolean;
  signal: AbortSignal;
  logger: Logger;
  services: Services;
  /** Shows what is being done inside a tool that works for long. */
  report: (activity: ToolActivity) => void;
}

export interface ToolOutput {
  /** Text, or a value that is serialised to JSON for the model. */
  content: unknown;
  /** Where third-party content came from. Defaults to the tool name. */
  source?: string;
  /** Overrides `untrustedOutput` when only some results contain third-party text. */
  untrusted?: boolean;
  /** The third-party sources read by another agent to get to this result, as its run named them. */
  sources?: readonly string[];
  /** The pages of the web behind the result, for who wants to check it. */
  citations?: Citations;
  /** Said by the tool itself: it stays outside what third parties wrote. */
  note?: string;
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
  /** Can only make JARVIS do less, so it never waits for a confirmation. */
  brake?: boolean;
  /**
   * Works also when nobody knows who is asking, as through Siri on a locked phone: it only adds
   * something, or tells no more than what fills the day of the user. A function when only some calls do.
   */
  forAnyone?: boolean | ((input: Input) => boolean);
  /**
   * A place kept apart, such as a computer where JARVIS has an account of its own. What is read there
   * makes every other tool ask before acting, but not the tools of the same place: whatever a file
   * can make them do stays where the file already was.
   */
  confinedTo?: string;
  /** Called again with the same call id, it goes on with the same action instead of repeating it. */
  resumable?: boolean;
  /** Never tried again by itself after a failure, although it changes nothing: it costs too much. */
  once?: boolean;
  /** What it is used for, when the risk does not say it. */
  kind?: ToolActivityKind;
  /** The agent that is given the work. */
  assignee?: (input: Input) => string;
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
  forAnyone: boolean;
  urls: string[];
  agentId: string | null;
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
  readonly brake: boolean;
  /** At least some of its calls. */
  readonly forAnyone: boolean;
  readonly confinedTo: string | null;
  readonly resumable: boolean;
  readonly once: boolean;
  readonly kind: ToolActivityKind | null;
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
    brake: options.brake ?? false,
    forAnyone: Boolean(options.forAnyone),
    confinedTo: options.confinedTo ?? null,
    resumable: options.resumable ?? false,
    once: options.once ?? false,
    kind: options.kind ?? null,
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
          forAnyone:
            typeof options.forAnyone === 'function'
              ? options.forAnyone(input)
              : (options.forAnyone ?? false),
          urls: options.urls?.(input) ?? [],
          agentId: options.assignee?.(input) ?? null,
          summarize: (locale) => options.summarize(input, locale),
          execute: (context) => options.execute(input, context),
        },
      };
    },
  };
}
