import type { AutonomyMode, Scope, ToolRisk } from '@jarvis/types';
import { AutonomyModeSchema, ScopeSchema, ToolRiskSchema } from '@jarvis/types';
import { describe, expect, it } from 'vitest';
import {
  canRemember,
  evaluatePolicy,
  scopeDefinition,
  SCOPES,
  worksLocked,
  type PolicyContext,
} from '../src';

function context(overrides: Partial<PolicyContext> = {}): PolicyContext {
  return {
    locked: false,
    mode: 'assisted',
    grantedScopes: new Set<Scope>(),
    integrationConnected: true,
    rule: null,
    tainted: false,
    unverifiedUrl: false,
    ...overrides,
  };
}

describe('autonomy modes', () => {
  const expected: Record<AutonomyMode, Record<ToolRisk, 'allow' | 'ask'>> = {
    manual: {
      read_internal: 'allow',
      read_external: 'ask',
      write_internal: 'ask',
      write_external: 'ask',
      sensitive: 'ask',
    },
    assisted: {
      read_internal: 'allow',
      read_external: 'allow',
      write_internal: 'allow',
      write_external: 'ask',
      sensitive: 'ask',
    },
    autonomous: {
      read_internal: 'allow',
      read_external: 'allow',
      write_internal: 'allow',
      write_external: 'allow',
      sensitive: 'ask',
    },
  };

  for (const mode of AutonomyModeSchema.options) {
    for (const risk of ToolRiskSchema.options) {
      it(`${mode} + ${risk} -> ${expected[mode][risk]}`, () => {
        expect(evaluatePolicy({ risk, scopes: [] }, context({ mode })).effect).toBe(
          expected[mode][risk],
        );
      });
    }
  }
});

describe('safety rules', () => {
  it('always asks for sensitive tools, whatever the user preferences are', () => {
    for (const mode of AutonomyModeSchema.options) {
      const decision = evaluatePolicy(
        { risk: 'sensitive', scopes: [] },
        context({ mode, rule: 'always_allow' }),
      );
      expect(decision).toMatchObject({ effect: 'ask', reason: 'sensitive_action' });
    }
  });

  it('stops external writes after reading untrusted content, also in autonomous mode', () => {
    const decision = evaluatePolicy(
      { risk: 'write_external', scopes: [] },
      context({ mode: 'autonomous', tainted: true, rule: 'always_allow' }),
    );
    expect(decision).toMatchObject({ effect: 'ask', reason: 'untrusted_context' });
  });

  it('asks before third-party text can write something later runs will trust', () => {
    const save = { risk: 'write_internal' as const, scopes: [], trustedWrite: true };
    expect(evaluatePolicy(save, context()).effect).toBe('allow');
    expect(evaluatePolicy(save, context({ tainted: true, rule: 'always_allow' }))).toMatchObject({
      effect: 'ask',
      reason: 'untrusted_context',
    });
    const reminder = { risk: 'write_internal' as const, scopes: [] };
    expect(evaluatePolicy(reminder, context({ tainted: true })).effect).toBe('allow');
  });

  it('stops a URL composed by the model after reading untrusted content', () => {
    const tool = { risk: 'read_external' as const, scopes: [] };
    expect(evaluatePolicy(tool, context({ tainted: true, unverifiedUrl: true }))).toMatchObject({
      effect: 'ask',
      reason: 'unverified_url',
    });
    // Also when what was read cannot steer the tool itself.
    expect(evaluatePolicy(tool, context({ unverifiedUrl: true }))).toMatchObject({
      reason: 'unverified_url',
    });
    expect(evaluatePolicy(tool, context({ tainted: true })).effect).toBe('allow');
  });

  it('refuses tools the user has switched off', () => {
    expect(
      evaluatePolicy({ risk: 'read_internal', scopes: [] }, context({ rule: 'never' })),
    ).toEqual({ effect: 'deny', reason: 'user_rule' });
  });

  it('refuses tools whose integration is not connected', () => {
    expect(
      evaluatePolicy(
        { risk: 'read_external', scopes: [] },
        context({ integrationConnected: false }),
      ),
    ).toEqual({ effect: 'deny', reason: 'integration_not_connected' });
  });
});

describe('the emergency brake', () => {
  it('leaves to a locked JARVIS only what he already has, whatever the user had allowed', () => {
    for (const mode of AutonomyModeSchema.options) {
      for (const risk of ToolRiskSchema.options) {
        const locked = context({ locked: true, mode, rule: 'always_allow' });
        const decision = evaluatePolicy({ risk, scopes: [] }, locked);
        expect(worksLocked({ risk })).toBe(risk === 'read_internal');
        expect(decision).toEqual(
          risk === 'read_internal' ? { effect: 'allow' } : { effect: 'deny', reason: 'locked' },
        );
      }
    }
  });

  it('lets what stops him work at once, even when he is locked or has read texts of others', () => {
    const stop = { risk: 'write_internal' as const, scopes: [], brake: true };
    expect(evaluatePolicy(stop, context({ mode: 'manual' })).effect).toBe('allow');
    expect(evaluatePolicy(stop, context({ tainted: true, locked: true })).effect).toBe('allow');
    // Unless the user has said otherwise.
    expect(evaluatePolicy(stop, context({ rule: 'always_ask' }))).toMatchObject({ effect: 'ask' });
    expect(evaluatePolicy(stop, context({ rule: 'never' }))).toMatchObject({ effect: 'deny' });
  });
});

describe('explicit permissions', () => {
  it('asks for the missing scopes, listing only those', () => {
    const decision = evaluatePolicy(
      { risk: 'read_external', scopes: ['google.gmail:read', 'web:read'] },
      context({ mode: 'autonomous', grantedScopes: new Set<Scope>(['web:read']) }),
    );
    expect(decision).toEqual({
      effect: 'ask',
      reason: 'scope_grant_required',
      grantScopes: ['google.gmail:read'],
    });
  });

  it('requests missing scopes together with the confirmation of a sensitive action', () => {
    expect(evaluatePolicy({ risk: 'sensitive', scopes: ['google.gmail:send'] }, context())).toEqual(
      { effect: 'ask', reason: 'sensitive_action', grantScopes: ['google.gmail:send'] },
    );
  });

  it('applies per-tool rules once the safety rules are satisfied', () => {
    expect(
      evaluatePolicy({ risk: 'write_external', scopes: [] }, context({ rule: 'always_allow' })),
    ).toEqual({ effect: 'allow' });
    expect(
      evaluatePolicy(
        { risk: 'read_internal', scopes: [] },
        context({ mode: 'autonomous', rule: 'always_ask' }),
      ),
    ).toMatchObject({ effect: 'ask', reason: 'user_rule' });
  });
});

describe('catalogue', () => {
  it('describes every scope in every language', () => {
    expect(SCOPES.map((definition) => definition.scope).sort()).toEqual(
      [...ScopeSchema.options].sort(),
    );
    for (const { text } of SCOPES) {
      expect(
        text.it.title && text.it.description && text.en.title && text.en.description,
      ).toBeTruthy();
    }
    expect(scopeDefinition('home:control').provider).toBe('home_assistant');
  });

  it('offers "do not ask again" only where it has an effect', () => {
    expect(canRemember('write_external', 'mode_requires_confirmation')).toBe(true);
    expect(canRemember('write_external', 'untrusted_context')).toBe(false);
    expect(canRemember('sensitive', 'sensitive_action')).toBe(false);
  });
});

describe('whoever has not been recognised', () => {
  const BOTH = [true, false];
  const decide = (
    risk: ToolRisk,
    forAnyone: boolean,
    tellsAll: boolean,
    more: Partial<PolicyContext> = {},
  ) =>
    evaluatePolicy(
      { risk, scopes: [], forAnyone },
      context({ mode: 'autonomous', unrecognized: true, tellsAll, ...more }),
    );

  it('hears only what is for anyone, unless the user has chosen otherwise', () => {
    for (const risk of ['read_internal', 'read_external'] as const) {
      expect(decide(risk, true, false)).toEqual({ effect: 'allow' });
      expect(decide(risk, false, false)).toEqual({ effect: 'deny', reason: 'unrecognized' });
      expect(decide(risk, false, true)).toEqual({ effect: 'allow' });
    }
  });

  it('is told so before being asked for a permission that would not be enough', () => {
    const tool = { risk: 'read_external', scopes: ['google.gmail:read'] } as const;
    const stranger = context({ unrecognized: true });
    expect(evaluatePolicy(tool, stranger)).toEqual({ effect: 'deny', reason: 'unrecognized' });
  });

  it('adds something, and leaves the rest to a confirmation of the user', () => {
    for (const tellsAll of BOTH) {
      expect(decide('write_internal', true, tellsAll)).toEqual({ effect: 'allow' });
      expect(decide('write_internal', false, tellsAll)).toMatchObject({
        effect: 'ask',
        reason: 'unrecognized',
      });
    }
  });

  it('is never let through by a rule, nor by the most trusting mode', () => {
    for (const tellsAll of BOTH) {
      for (const rule of ['always_allow', null] as const) {
        const asked = { effect: 'ask', reason: 'unrecognized' };
        expect(decide('write_internal', false, tellsAll, { rule })).toMatchObject(asked);
        expect(decide('write_external', false, tellsAll, { rule })).toMatchObject(asked);
        for (const forAnyone of BOTH) {
          expect(decide('sensitive', forAnyone, tellsAll, { rule })).toMatchObject(asked);
        }
      }
      expect(decide('read_internal', true, tellsAll, { rule: 'never' })).toEqual({
        effect: 'deny',
        reason: 'user_rule',
      });
    }
    expect(canRemember('write_internal', 'unrecognized')).toBe(false);
  });

  it('is named to whoever decides, unless there is something worse to say', () => {
    const asked = (more: Partial<PolicyContext>) =>
      decide('write_external', true, false, { mode: 'assisted', ...more });
    expect(asked({})).toMatchObject({ effect: 'ask', reason: 'unrecognized' });
    expect(asked({ tainted: true })).toMatchObject({ effect: 'ask', reason: 'untrusted_context' });
  });

  it('never has more than the user', () => {
    const strength = { allow: 2, ask: 1, deny: 0 };
    for (const mode of AutonomyModeSchema.options) {
      for (const risk of ToolRiskSchema.options) {
        for (const forAnyone of BOTH) {
          for (const more of [{}, { locked: true }, { tainted: true }, { unverifiedUrl: true }]) {
            const user = decide(risk, forAnyone, false, { mode, unrecognized: false, ...more });
            for (const tellsAll of BOTH) {
              const stranger = decide(risk, forAnyone, tellsAll, { mode, ...more });
              expect(strength[stranger.effect]).toBeLessThanOrEqual(strength[user.effect]);
            }
          }
        }
      }
    }
  });
});
