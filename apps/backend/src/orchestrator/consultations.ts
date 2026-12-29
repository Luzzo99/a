import { createRunState, runAgent, type RunnerHooks, type ToolContext } from '@jarvis/agent-sdk';
import { ZERO_USAGE, type ChatModel, type Usage } from '@jarvis/ai-engine';
import { AppError, type Clock } from '@jarvis/shared';
import type { AutonomyMode, Citations } from '@jarvis/types';
import type { Metrics } from '../core/metrics';
import type { Database } from '../database/client';
import { getSettings, getUser } from '../database/users';
import { userReference } from '../security/crypto';
import type { PermissionService } from '../security/permission-service';
import type { UsageService } from '../security/usage-service';
import type { ToolServices } from '../tools/services';
import type { RunContextBuilder } from './run-context';
import { metricAgent, type ToolRecords } from './tool-records';

/** A part of a job, not a job: whoever asked still has to put the answers together. */
const MAX_STEPS = 12;
/** Something read before by the agent that asks: it may be behind what it asks. */
const ASKER = 'richiesta di un altro agente';

export interface ConsultationsOptions {
  db: Database;
  context: RunContextBuilder;
  permissions: PermissionService;
  usage: UsageService;
  records: ToolRecords;
  metrics: Metrics;
  model: ChatModel;
  clock: Clock;
  secret: Uint8Array;
}

/**
 * An agent asks another one for a part of the work while the user waits, also several at once. Who is
 * asked can read, search and work things out, but changes nothing: the actions stay with the agent the
 * user is talking to, where they can be confirmed.
 */
export class Consultations {
  constructor(private readonly options: ConsultationsOptions) {}

  async ask(
    input: { agentId: string; task: string },
    asker: ToolContext<ToolServices>,
  ): Promise<{ agent: string; answer: string; sources: string[]; citations: Citations }> {
    const { db, context, permissions, usage, records, metrics, model, clock, secret } =
      this.options;
    const { userId, runId } = asker;
    const known = await context.colleagues(userId, asker.agentId);
    if (!known.some((agent) => agent.id === input.agentId)) {
      throw new AppError(
        'not_found',
        `L'agente "${input.agentId}" non esiste. Puoi chiedere a: ${known.map((agent) => agent.id).join(', ')}`,
      );
    }
    const [user, settings] = await Promise.all([getUser(db, userId), getSettings(db, userId)]);
    await usage.assertTokens(user);
    const prepared = await context.build({
      user,
      agentId: input.agentId,
      mode: settings.autonomyMode,
      channel: 'consultation',
      memoryEnabled: settings.memoryEnabled,
      siri: asker.unrecognized,
      query: input.task,
    });

    const who = { userId, runId, agentId: input.agentId };
    let counted: Usage = ZERO_USAGE;
    const count = async (total: Usage) => {
      const delta = {
        inputTokens: total.inputTokens - counted.inputTokens,
        cachedInputTokens: total.cachedInputTokens - counted.cachedInputTokens,
        outputTokens: total.outputTokens - counted.outputTokens,
      };
      counted = total;
      await usage.recordTokens(userId, delta);
    };
    const hooks: RunnerHooks<ToolServices> = {
      authorize: async (request) => {
        const decision = await permissions.authorize(
          userId,
          READING_MODES[settings.autonomyMode],
          request,
          asker.unrecognized,
        );
        return decision.effect === 'ask' ? { effect: 'deny', reason: 'nobody_to_ask' } : decision;
      },
      onToolFinished: (use) => records.used(who, use),
      onInjection: (event) => records.injection(who, event),
      onActivity: (activity) =>
        asker.report({
          ...activity,
          callId: `${asker.callId}/${activity.callId}`,
          agentId: input.agentId,
        }),
      onCheckpoint: (state) => count(state.usage),
    };

    try {
      const outcome = await runAgent<ToolServices>({
        agent: { ...prepared.agent, maxSteps: Math.min(prepared.agent.maxSteps, MAX_STEPS) },
        system: prepared.system,
        tools: prepared.tools,
        state: createRunState([{ role: 'user', content: input.task }], {
          untrustedSources: asker.tainted ? [ASKER] : [],
        }),
        hooks,
        context: { ...asker, channel: 'consultation' },
        model,
        userRef: userReference(userId, secret),
        signal: asker.signal,
        now: clock,
      });
      if (outcome.status !== 'completed') throw new Error('A consultation cannot wait');
      await count(outcome.state.usage);
      metrics.runs.inc({
        kind: 'consultation',
        agent: metricAgent(input.agentId),
        outcome: 'completed',
      });
      return {
        agent: prepared.agent.name,
        answer: outcome.text,
        sources: outcome.state.untrustedSources.filter((source) => source !== ASKER),
        citations: outcome.citations,
      };
    } catch (error) {
      metrics.runs.inc({
        kind: 'consultation',
        agent: metricAgent(input.agentId),
        outcome: asker.signal.aborted ? 'cancelled' : 'failed',
      });
      throw error;
    }
  }
}

/** In manual mode asking another agent has been confirmed already, with what it is going to look for. */
const READING_MODES: Record<AutonomyMode, AutonomyMode> = {
  manual: 'assisted',
  assisted: 'assisted',
  autonomous: 'autonomous',
};
