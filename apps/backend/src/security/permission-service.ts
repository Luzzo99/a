import type { Tool, AuthorizeInput } from '@jarvis/agent-sdk';
import {
  evaluatePolicy,
  scopeDefinition,
  scopesOf,
  worksForAnyone,
  worksLocked,
  type PolicyDecision,
} from '@jarvis/permissions';
import type {
  AutonomyMode,
  IntegrationProvider,
  Locale,
  PermissionGrant,
  Scope,
  ToolRule,
} from '@jarvis/types';
import type { Database, Queryable } from '../database/client';

export interface AccessSnapshot {
  /** The user has stopped JARVIS: see `lock.ts`. */
  locked: boolean;
  scopes: Map<Scope, Date>;
  rules: Map<string, ToolRule>;
  /** Connected services, with what each one accepted when it was connected. */
  providers: Map<IntegrationProvider, ReadonlySet<Scope>>;
  /** Whoever asks through Siri may hear everything. */
  tellsAll: boolean;
}

/** True when the service a tool needs is connected and accepts what the tool does. */
export function isReachable(
  tool: Pick<Tool<unknown>, 'provider' | 'scopes'>,
  access: AccessSnapshot,
): boolean {
  if (tool.provider === null) return true;
  const accepted = access.providers.get(tool.provider);
  return accepted !== undefined && tool.scopes.every((scope) => accepted.has(scope));
}

/** What each user allows: permissions, rules about single tools and connected services. */
export class PermissionService {
  constructor(private readonly db: Database) {}

  async snapshot(userId: string): Promise<AccessSnapshot> {
    const { rows } = await this.db.query<{ type: string; name: string; value: string }>(
      `select 'scope' as type, scope as name, (extract(epoch from granted_at) * 1000)::bigint::text as value
         from permission_grants where user_id = $1
       union all select 'rule', tool, rule from tool_rules where user_id = $1
       union all select 'provider', provider, coalesce(config ->> 'scopes', '[]')
         from integrations where user_id = $1 and status = 'connected'
       union all select 'lock', '', '' from users where id = $1 and locked_at is not null
       union all select 'siri', '', '' from siri_commands where user_id = $1 and tells_all`,
      [userId],
    );
    const snapshot: AccessSnapshot = {
      locked: false,
      scopes: new Map(),
      rules: new Map(),
      providers: new Map(),
      tellsAll: false,
    };
    for (const { type, name, value } of rows) {
      if (type === 'lock') snapshot.locked = true;
      if (type === 'siri') snapshot.tellsAll = true;
      if (type === 'scope') snapshot.scopes.set(name as Scope, new Date(Number(value)));
      if (type === 'rule') snapshot.rules.set(name, value as ToolRule);
      if (type === 'provider') {
        snapshot.providers.set(name as IntegrationProvider, new Set(JSON.parse(value) as Scope[]));
      }
    }
    return snapshot;
  }

  /** Reads the permissions at every call: revoking one stops a run that is already going. */
  async authorize<Services>(
    userId: string,
    mode: AutonomyMode,
    { tool, risk, forAnyone, tainted, unverifiedUrl }: AuthorizeInput<Services>,
    /** Nobody knows who has asked: it was through Siri. */
    unrecognized = false,
  ): Promise<PolicyDecision> {
    const access = await this.snapshot(userId);
    return evaluatePolicy(
      {
        risk,
        scopes: tool.scopes,
        trustedWrite: tool.trustedWrite,
        brake: tool.brake,
        forAnyone,
      },
      {
        locked: access.locked,
        mode,
        grantedScopes: new Set(access.scopes.keys()),
        integrationConnected: isReachable(tool, access),
        rule: access.rules.get(tool.name) ?? null,
        tainted,
        unverifiedUrl,
        unrecognized,
        tellsAll: access.tellsAll,
      },
    );
  }

  async grant(userId: string, scopes: readonly Scope[], db: Queryable = this.db): Promise<void> {
    if (scopes.length === 0) return;
    await db.query(
      `insert into permission_grants (user_id, scope)
       select $1, unnest($2::text[]) on conflict do nothing`,
      [userId, [...scopes]],
    );
  }

  async revoke(userId: string, scopes: readonly Scope[], db: Queryable = this.db): Promise<void> {
    await db.query('delete from permission_grants where user_id = $1 and scope = any($2::text[])', [
      userId,
      [...scopes],
    ]);
  }

  async setRule(
    userId: string,
    tool: string,
    rule: ToolRule | null,
    db: Queryable = this.db,
  ): Promise<void> {
    if (rule === null) {
      await db.query('delete from tool_rules where user_id = $1 and tool = $2', [userId, tool]);
      return;
    }
    await db.query(
      `insert into tool_rules (user_id, tool, rule) values ($1, $2, $3)
       on conflict (user_id, tool) do update set rule = excluded.rule`,
      [userId, tool, rule],
    );
  }

  describe(
    provider: IntegrationProvider | null,
    access: AccessSnapshot,
    locale: Locale,
  ): PermissionGrant[] {
    return scopesOf(provider).map(({ scope, text }) => ({
      scope,
      ...text[locale],
      granted: access.scopes.has(scope),
      grantedAt: access.scopes.get(scope)?.toISOString() ?? null,
    }));
  }

  /** Tools the user can really use now: those of services not connected would only waste context. */
  usable<Services>(
    tools: readonly Tool<Services>[],
    access: AccessSnapshot,
    unrecognized = false,
  ): Tool<Services>[] {
    return tools.filter(
      (tool) =>
        isReachable(tool, access) &&
        access.rules.get(tool.name) !== 'never' &&
        (!access.locked || worksLocked(tool)) &&
        // Those that change something are left: they ask the user, in the app.
        (!unrecognized || !tool.risk.startsWith('read_') || worksForAnyone(tool, access.tellsAll)),
    );
  }

  isProviderScope(scope: Scope, provider: IntegrationProvider): boolean {
    return scopeDefinition(scope).provider === provider;
  }
}
