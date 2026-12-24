import type { AgentDefinition, AgentRegistry, ToolRegistry } from '@jarvis/agent-sdk';
import { AppError } from '@jarvis/shared';
import type { AgentInfo, SaveCustomAgentRequest } from '@jarvis/types';
import { z } from 'zod';
import type { Database } from '../database/client';
import type { ToolServices } from '../tools/services';

const MAX_CUSTOM_AGENTS = 20;

interface CustomAgentRow {
  id: string;
  name: string;
  description: string;
  instructions: string;
  tools: string[];
}

/** Built-in agents plus the ones created by each user, seen as a single list. */
export class AgentService {
  constructor(
    private readonly db: Database,
    private readonly builtin: AgentRegistry,
    private readonly tools: ToolRegistry<ToolServices>,
  ) {}

  async list(userId: string): Promise<AgentDefinition[]> {
    const { rows } = await this.db.query<CustomAgentRow>(
      'select * from custom_agents where user_id = $1 order by created_at',
      [userId],
    );
    return [...this.builtin.list(), ...rows.map((row) => this.toDefinition(row))];
  }

  async find(userId: string, agentId: string): Promise<AgentDefinition | null> {
    const builtin = this.builtin.get(agentId);
    if (builtin) return builtin;
    if (!z.uuid().safeParse(agentId).success) return null;
    const { rows } = await this.db.query<CustomAgentRow>(
      'select * from custom_agents where user_id = $1 and id = $2',
      [userId, agentId],
    );
    return rows[0] ? this.toDefinition(rows[0]) : null;
  }

  async get(userId: string, agentId: string): Promise<AgentDefinition> {
    const agent = await this.find(userId, agentId);
    if (!agent) throw new AppError('not_found', 'Agente non trovato');
    return agent;
  }

  async listInfo(userId: string): Promise<AgentInfo[]> {
    return (await this.list(userId)).map((agent) => this.toInfo(agent));
  }

  async create(userId: string, input: SaveCustomAgentRequest): Promise<AgentInfo> {
    this.assertTools(input.tools);
    const agent = await this.db.transaction(async (tx) => {
      await tx.query('select id from users where id = $1 for update', [userId]);
      const count = await tx.query<{ count: number }>(
        'select count(*) as count from custom_agents where user_id = $1',
        [userId],
      );
      if ((count.rows[0]?.count ?? 0) >= MAX_CUSTOM_AGENTS) {
        throw new AppError('conflict', `Puoi creare al massimo ${MAX_CUSTOM_AGENTS} agenti`);
      }
      const { rows } = await tx.query<CustomAgentRow>(
        `insert into custom_agents (user_id, name, description, instructions, tools)
         values ($1, $2, $3, $4, $5) returning *`,
        [userId, input.name, input.description, input.instructions, input.tools],
      );
      return rows[0] as CustomAgentRow;
    });
    return this.toInfo(this.toDefinition(agent));
  }

  async update(userId: string, agentId: string, input: SaveCustomAgentRequest): Promise<AgentInfo> {
    this.assertCustom(agentId);
    this.assertTools(input.tools);
    const { rows } = await this.db.query<CustomAgentRow>(
      `update custom_agents set name = $3, description = $4, instructions = $5, tools = $6,
         updated_at = now()
       where user_id = $1 and id = $2 returning *`,
      [userId, agentId, input.name, input.description, input.instructions, input.tools],
    );
    if (!rows[0]) throw new AppError('not_found', 'Agente non trovato');
    return this.toInfo(this.toDefinition(rows[0]));
  }

  async delete(userId: string, agentId: string): Promise<void> {
    this.assertCustom(agentId);
    const { rowCount } = await this.db.query(
      'delete from custom_agents where user_id = $1 and id = $2',
      [userId, agentId],
    );
    if (rowCount === 0) throw new AppError('not_found', 'Agente non trovato');
  }

  private assertCustom(agentId: string): void {
    if (this.builtin.get(agentId)) {
      throw new AppError('forbidden', 'Gli agenti predefiniti non si possono modificare');
    }
    if (!z.uuid().safeParse(agentId).success) {
      throw new AppError('not_found', 'Agente non trovato');
    }
  }

  private assertTools(names: readonly string[]): void {
    const unknown = names.filter((name) => !this.tools.get(name));
    if (unknown.length > 0) {
      throw new AppError('validation_error', `Strumenti sconosciuti: ${unknown.join(', ')}`);
    }
  }

  private toDefinition(row: CustomAgentRow): AgentDefinition {
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      icon: 'bot',
      instructions: row.instructions,
      // A tool removed from JARVIS must not break the agents that used it.
      tools: row.tools.filter((name) => this.tools.get(name)),
      tier: 'smart',
      maxSteps: 14,
      effort: 'medium',
    };
  }

  private toInfo(agent: AgentDefinition): AgentInfo {
    const builtin = this.builtin.get(agent.id) !== undefined;
    return {
      id: agent.id,
      name: agent.name,
      description: agent.description,
      icon: agent.icon,
      builtin,
      tools: agent.tools,
      instructions: builtin ? null : agent.instructions,
    };
  }
}
