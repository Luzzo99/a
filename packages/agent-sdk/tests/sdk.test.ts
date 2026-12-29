import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  AgentRegistry,
  buildSystemPrompt,
  createRunState,
  defineTool,
  hasUnverifiedUrl,
  ToolRegistry,
  type AgentDefinition,
} from '../src';

const tool = (name: string) =>
  defineTool({
    name,
    title: { it: name, en: name },
    description: 'd',
    input: z.object({ action: z.enum(['get', 'post']) }),
    risk: 'sensitive',
    riskOf: ({ action }) => (action === 'get' ? 'read_external' : 'sensitive'),
    forAnyone: ({ action }) => action === 'get',
    summarize: ({ action }) => action,
    execute: async () => ({ content: null }),
  });

const agent = (id: string, tools: string[]): AgentDefinition => ({
  id,
  name: id,
  description: { it: 'd', en: 'd' },
  icon: 'i',
  instructions: 'Aiuta.',
  tools,
  tier: 'smart',
  maxSteps: 5,
});

describe('definitions', () => {
  it('computes the risk of the single call, and whether anyone can have it done', () => {
    const [get, post] = ['get', 'post'].map((action) =>
      tool('http').prepare(JSON.stringify({ action })),
    );
    expect(get).toMatchObject({ ok: true, call: { risk: 'read_external', forAnyone: true } });
    expect(post).toMatchObject({ ok: true, call: { risk: 'sensitive', forAnyone: false } });
    expect(tool('http')).toMatchObject({ risk: 'sensitive', forAnyone: true });
  });

  it('rejects names the providers would refuse', () => {
    expect(() => tool('http.get')).toThrow('Invalid tool name');
  });

  it('keeps the order of the selected tools and ignores removed ones', () => {
    const registry = new ToolRegistry().register(tool('aa'), tool('bb'), tool('cc'));
    expect(registry.select(['cc', 'gone', 'aa']).map((item) => item.name)).toEqual(['cc', 'aa']);
    expect(() => registry.register(tool('aa'))).toThrow('already registered');
  });

  it('accepts new agents and detects configuration mistakes at startup', () => {
    const agents = new AgentRegistry(new Set(['aa'])).register(agent('one', ['aa']));
    agents.register(agent('two', []));
    expect(agents.list().map((item) => item.id)).toEqual(['one', 'two']);
    expect(() => agents.register(agent('one', []))).toThrow('already registered');
    expect(() => agents.register(agent('three', ['zz']))).toThrow('unknown tools: zz');
  });
});

describe('URL provenance', () => {
  it('trusts the user and tool results, not the model', () => {
    const state = createRunState([
      { role: 'user', content: 'apri https://Example.com/a' },
      { role: 'assistant', content: 'provo https://modello.example/x' },
      { role: 'tool', toolCallId: '1', toolName: 't', content: '{"url":"https://b.example/"}' },
    ]);
    expect(hasUnverifiedUrl(state, ['https://example.com/a', 'https://b.example'])).toBe(false);
    expect(hasUnverifiedUrl(state, ['https://modello.example/x'])).toBe(true);
    expect(hasUnverifiedUrl(state, ['https://b.example/?dato=1'])).toBe(true);
    expect(hasUnverifiedUrl(state, ['non-valido'])).toBe(true);
    expect(hasUnverifiedUrl(state, [])).toBe(false);
  });
});

describe('system prompt', () => {
  const input = {
    agent: { name: 'Research Agent', instructions: 'Cerca.' },
    user: { displayName: 'Anna', locale: 'it' as const, timezone: 'Europe/Rome' },
    mode: 'assisted' as const,
    now: new Date('2026-03-01T09:30:00Z'),
  };

  it('contains safety rules, language and local time', () => {
    const prompt = buildSystemPrompt({
      ...input,
      lessons: '- [1f2e3d4c] Usa i grammi',
      memories: '- Vive a Torino',
      summary: 'Viaggio',
    });
    for (const part of [
      'untrusted_content',
      'italiano',
      '10:30',
      'Usa i grammi',
      'Vive a Torino',
      'Viaggio',
      'Anna',
    ]) {
      expect(prompt).toContain(part);
    }
  });

  it('says how JARVIS talks to this person, and nothing where nobody listens', () => {
    const formal = buildSystemPrompt({
      ...input,
      personality: { style: 'essential', formal: true, address: 'Capo' },
    });
    expect(formal).toContain('Carattere: essenziale');
    expect(formal).toContain("Dai del Lei all'utente.");
    expect(formal).toContain('Appellativo scelto: «Capo». Usalo in ogni risposta');
    expect(formal).toContain('Non dedurre dal nome se è un uomo o una donna');
    const friendly = { style: 'friendly' as const, formal: false, address: '' };
    const familiar = buildSystemPrompt({ ...input, personality: friendly });
    expect(familiar).toContain("Dai del tu all'utente.");
    expect(familiar).toContain('Chiamalo «Anna» solo ogni tanto');
    const title = { ...friendly, formal: true, address: 'signora' };
    const lady = buildSystemPrompt({ ...input, personality: title });
    expect(lady).toContain('Appellativo scelto: «signora».');
    expect(lady).toContain("Quando ti rivolgi all'utente o ne parli usa il femminile.");
    const english = buildSystemPrompt({
      ...input,
      user: { ...input.user, locale: 'en' },
      personality: { ...friendly, formal: true, address: 'signore' },
    });
    expect(english).toContain('Appellativo scelto: «sir».');
    expect(english).toContain('Carattere: caldo');
    expect(english).not.toContain('Dai del');
    expect(buildSystemPrompt(input)).not.toContain('Carattere');
  });

  it('says what the user has just been told, and how to repeat it where it is possible', () => {
    const notices = '- 10:20 «Dentista: Domani alle 9»';
    const told = buildSystemPrompt({ ...input, notices });
    expect(told).toContain(`dal più recente:\n${notices}\n`);
    expect(told).not.toContain('nuovo promemoria');
    const again = buildSystemPrompt({ ...input, notices, canRemind: true });
    expect(again).toMatch(/nuovo promemoria.*«domani».*lascia com'è quello che si ripete\.$/);
    expect(buildSystemPrompt({ ...input, canRemind: true })).not.toContain('Avvisi');
  });

  it('keeps the same prefix when only the time and the memories change', () => {
    const a = buildSystemPrompt({ ...input, memories: '- A' });
    const b = buildSystemPrompt({
      ...input,
      now: new Date('2026-04-01T09:30:00Z'),
      memories: '- B',
    });
    const shared = [...a].findIndex((char, index) => char !== b[index]);
    expect(shared).toBeGreaterThan(a.length * 0.8);
  });
});
