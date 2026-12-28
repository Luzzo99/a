import type { ToolOutcome, ToolRegistry } from '@jarvis/agent-sdk';
import type { ToolRisk } from '@jarvis/types';
import type { Metrics } from '../core/metrics';
import type { AuditLog } from '../security/audit';
import type { ToolServices } from '../tools/services';

/** The run in which something happened, and the agent that was working. */
export interface ToolUser {
  userId: string;
  runId: string;
  agentId: string;
}

/** Counts what the tools do and writes it in the log that the user can read. */
export class ToolRecords {
  constructor(
    private readonly options: {
      registry: ToolRegistry<ToolServices>;
      metrics: Metrics;
      audit: AuditLog;
    },
  ) {}

  async used(
    { userId, runId, agentId }: ToolUser,
    use: { tool: string; risk: ToolRisk | null; outcome: ToolOutcome; summary: string },
  ): Promise<void> {
    const { registry, metrics, audit } = this.options;
    const { tool, risk, outcome, summary } = use;
    metrics.toolCalls.inc({ tool: registry.get(tool) ? tool : 'unknown', outcome });
    if (risk === null || risk === 'read_internal') return;
    await audit.record({
      userId,
      actor: 'agent',
      action: `tool.${tool}`,
      target: summary,
      outcome: outcome === 'completed' ? 'success' : outcome === 'denied' ? 'denied' : 'failure',
      metadata: { agent: agentId, risk, runId },
    });
  }

  async injection(
    { userId, runId }: ToolUser,
    { tool, source, findings }: { tool: string; source: string; findings: string[] },
  ): Promise<void> {
    this.options.metrics.injections.inc({ tool });
    await this.options.audit.record({
      userId,
      actor: 'system',
      action: 'security.prompt_injection',
      target: source,
      outcome: 'denied',
      metadata: { tool, findings, runId },
    });
  }
}

/** Ids of custom agents would create one metric series for each user. */
export function metricAgent(agentId: string): string {
  return /^[0-9a-f-]{36}$/.test(agentId) ? 'custom' : agentId;
}
