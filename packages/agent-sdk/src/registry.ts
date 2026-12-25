import type { ModelTier } from '@jarvis/ai-engine';
import type { IntegrationProvider, Locale } from '@jarvis/types';
import type { Tool } from './tool';

export interface AgentDefinition {
  id: string;
  name: string;
  /** Shown to the user. The orchestrator reads the Italian one to choose the agent. */
  description: Record<Locale, string>;
  icon: string;
  instructions: string;
  tools: string[];
  /** Service the agent is useless without: until it is connected, no work is assigned to it. */
  provider?: IntegrationProvider;
  tier: ModelTier;
  /** Model calls allowed in one run before the agent has to answer with what it has. */
  maxSteps: number;
  effort?: 'low' | 'medium' | 'high';
}

export class ToolRegistry<Services> {
  private readonly tools = new Map<string, Tool<Services>>();

  register(...tools: Tool<Services>[]): this {
    for (const tool of tools) {
      if (this.tools.has(tool.name)) throw new Error(`Tool already registered: ${tool.name}`);
      this.tools.set(tool.name, tool);
    }
    return this;
  }

  get(name: string): Tool<Services> | undefined {
    return this.tools.get(name);
  }

  list(): Tool<Services>[] {
    return [...this.tools.values()];
  }

  /** Keeps the order of `names`, so that the prompt prefix stays the same between requests. */
  select(names: readonly string[]): Tool<Services>[] {
    return names.flatMap((name) => this.tools.get(name) ?? []);
  }
}

/** Adding an agent means registering one more definition: nothing else changes. */
export class AgentRegistry {
  private readonly agents = new Map<string, AgentDefinition>();

  constructor(private readonly toolNames: ReadonlySet<string>) {}

  register(...agents: AgentDefinition[]): this {
    for (const agent of agents) {
      if (this.agents.has(agent.id)) throw new Error(`Agent already registered: ${agent.id}`);
      const missing = agent.tools.filter((name) => !this.toolNames.has(name));
      if (missing.length > 0) {
        throw new Error(`Agent ${agent.id} uses unknown tools: ${missing.join(', ')}`);
      }
      this.agents.set(agent.id, agent);
    }
    return this;
  }

  get(id: string): AgentDefinition | undefined {
    return this.agents.get(id);
  }

  list(): AgentDefinition[] {
    return [...this.agents.values()];
  }
}
