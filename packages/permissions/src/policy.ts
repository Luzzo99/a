import type { ApprovalReason, AutonomyMode, Scope, ToolRisk, ToolRule } from '@jarvis/types';

export interface ToolPolicyInput {
  risk: ToolRisk;
  /** Permissions the user must have granted before the tool can run. */
  scopes: readonly Scope[];
  /** Writes text that later runs will trust as the user's own: memories, automations, goals. */
  trustedWrite?: boolean;
  /** Can only make JARVIS do less. */
  brake?: boolean;
  /** Works also when nobody knows who is asking. */
  forAnyone?: boolean;
}

export interface PolicyContext {
  /** The user has locked JARVIS: he may answer and read what he already has. */
  locked: boolean;
  mode: AutonomyMode;
  grantedScopes: ReadonlySet<Scope>;
  /** False when the tool needs an integration the user has not connected. */
  integrationConnected: boolean;
  rule: ToolRule | null;
  /** True once the run has read content written by third parties. */
  tainted: boolean;
  /** True when, after such content, the arguments contain a URL that never appeared in the run. */
  unverifiedUrl: boolean;
  /** Nobody knows who is asking, as through Siri on a locked phone. */
  unrecognized?: boolean;
  /** Even so they may hear everything: the user has chosen it. */
  tellsAll?: boolean;
}

export type PolicyDecision =
  | { effect: 'allow' }
  | { effect: 'ask'; reason: ApprovalReason; grantScopes: Scope[] }
  | {
      effect: 'deny';
      reason:
        'locked' | 'user_rule' | 'integration_not_connected' | 'nobody_to_ask' | 'unrecognized';
    };

/** Reasons that depend on what is happening, not on what the user likes. */
const PROTECTS: ReadonlySet<ApprovalReason> = new Set([
  'untrusted_context',
  'unverified_url',
  'unrecognized',
]);

const ASK_BY_MODE: Record<AutonomyMode, ReadonlySet<ToolRisk>> = {
  manual: new Set<ToolRisk>(['read_external', 'write_internal', 'write_external', 'sensitive']),
  assisted: new Set<ToolRisk>(['write_external', 'sensitive']),
  autonomous: new Set<ToolRisk>(['sensitive']),
};

/** What is left to a locked JARVIS. */
export function worksLocked({ risk, brake }: Pick<ToolPolicyInput, 'risk' | 'brake'>): boolean {
  return risk === 'read_internal' || brake === true;
}

const reads = (risk: ToolRisk) => risk.startsWith('read_');

/**
 * What is left to whoever has not been recognised. What reads the rest is refused, unless the user has
 * chosen otherwise; what changes the rest is confirmed by the user, in the app.
 */
export function worksForAnyone(
  { risk, brake, forAnyone }: Pick<ToolPolicyInput, 'risk' | 'brake' | 'forAnyone'>,
  tellsAll: boolean,
): boolean {
  return brake === true || forAnyone === true || (tellsAll && reads(risk));
}

/**
 * Decides whether a tool call runs, waits for the user or is refused.
 *
 * The decision depends only on facts the model cannot influence: the tool's declared risk, what the
 * user granted and where the content in the context came from. Rules are ordered from the strictest
 * to the most permissive, so a preference can never weaken a safety rule.
 */
export function evaluatePolicy(tool: ToolPolicyInput, context: PolicyContext): PolicyDecision {
  if (context.locked && !worksLocked(tool)) return { effect: 'deny', reason: 'locked' };
  if (context.rule === 'never') return { effect: 'deny', reason: 'user_rule' };
  if (!context.integrationConnected) {
    return { effect: 'deny', reason: 'integration_not_connected' };
  }
  // Who asks JARVIS to stop must not have to confirm it, unless they have chosen so.
  if (tool.brake && context.rule !== 'always_ask') return { effect: 'allow' };

  const { unrecognized = false, tellsAll = false } = context;
  const isOpen = !unrecognized || worksForAnyone(tool, tellsAll);
  if (!isOpen && reads(tool.risk)) return { effect: 'deny', reason: 'unrecognized' };

  const missing = tool.scopes.filter((scope) => !context.grantedScopes.has(scope));
  const ask = (reason: ApprovalReason): PolicyDecision => ({
    effect: 'ask',
    // Whoever decides must know that somebody else may have asked. That others may have written what
    // to do is worse, and is said in its place.
    reason: !unrecognized || PROTECTS.has(reason) ? reason : 'unrecognized',
    grantScopes: missing,
  });

  if (tool.risk === 'sensitive') return ask('sensitive_action');
  if (!isOpen) return ask('unrecognized');
  if (missing.length > 0) return ask('scope_grant_required');

  // Third-party text may be steering the model: it must not reach the outside world, nor plant
  // instructions for later, unattended.
  if (context.tainted && (tool.risk === 'write_external' || tool.trustedWrite)) {
    return ask('untrusted_context');
  }
  // A URL the model composed after reading third-party text can carry private data in its query.
  if (context.unverifiedUrl) return ask('unverified_url');

  if (context.rule === 'always_ask') return ask('user_rule');
  if (context.rule === 'always_allow') return { effect: 'allow' };

  return ASK_BY_MODE[context.mode].has(tool.risk)
    ? ask('mode_requires_confirmation')
    : { effect: 'allow' };
}

/** "Do not ask again" is offered only where the policy would honour it. */
export function canRemember(risk: ToolRisk, reason: ApprovalReason): boolean {
  return risk !== 'sensitive' && !PROTECTS.has(reason);
}
