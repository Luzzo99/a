import { AppError } from '@jarvis/shared';
import { describe, expect, it } from 'vitest';
import {
  CHANGING_PART,
  ClaudeChatModel,
  ClaudeWebSearch,
  type AskClaude,
  type AskOptions,
  type ClaudeAnswer,
  type ClaudeCall,
  type GenerateRequest,
  type GenerateResult,
  type ModelEvent,
} from '../src';

const TOOL = {
  name: 'todo_create',
  description: 'Aggiunge una cosa da fare',
  parameters: { type: 'object' },
};
const SPECS = [{ ...TOOL, strict: true }];
const user = (content: string) => ({ role: 'user' as const, content });

/** A Claude that answers with one text, or writes it a piece at a time. */
function claude(answer: string | ((call: ClaudeCall) => string), rest: Partial<ClaudeAnswer> = {}) {
  const calls: ClaudeCall[] = [];
  const ask = async (call: ClaudeCall, { onText }: AskOptions = {}) => {
    calls.push(call);
    const text = typeof answer === 'string' ? answer : answer(call);
    for (let end = 1; end < text.length; end += 1) onText?.(text.slice(0, end));
    return { text, truncated: false, sources: [], ...rest };
  };
  return { calls, model: modelOf(ask), search: new ClaudeWebSearch(ask) };
}
const modelOf = (ask: AskClaude) => new ClaudeChatModel(ask, { maxBytes: 250_000 });
const calling =
  (name: string, args: string) =>
  ({ marker }: ClaudeCall) =>
    `Lo segno.\n\n<call-${marker} name="${name}">\n${args}\n</call-${marker}>`;

const sizeOf = (call?: ClaudeCall) =>
  [call?.instructions, call?.context, ...(call?.turns ?? []).map(({ content }) => content)].reduce(
    (sum, text) => sum + Buffer.byteLength(text ?? ''),
    0,
  );

async function read(model: ClaudeChatModel, request: Partial<GenerateRequest>) {
  const events: ModelEvent[] = [];
  const stream = model.stream({ tier: 'smart', system: 'Sei JARVIS.', messages: [], ...request });
  for await (const event of stream) events.push(event);
  const last = events.at(-1);
  return {
    shown: events.map((event) => (event.type === 'text_delta' ? event.text : '')).join(''),
    withdrawn: events.some((event) => event.type === 'withdrawn'),
    result: last?.type === 'completed' ? last.result : undefined,
  };
}

describe('a conversation with Claude', () => {
  it('starts with the instructions, and shows the answer while it is written', async () => {
    const { model, calls } = claude('Ciao **Luca**!');
    const { shown, result } = await read(model, { messages: [user('Ciao')] });
    expect(shown).toBe('Ciao **Luca**!');
    expect(result).toMatchObject({ text: 'Ciao **Luca**!', toolCalls: [], finish: 'stop' });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      instructions: 'Sei JARVIS.',
      context: '',
      turns: [{ role: 'user', content: 'Ciao' }],
      tier: 'chosen',
      effort: 'low',
      webSearch: false,
    });
    expect(calls[0]).not.toHaveProperty('goesOnWith');
  });

  it('keeps apart from the instructions what is true only now', async () => {
    const { model, calls } = claude('Sono le nove.');
    const system = `Sei JARVIS.${CHANGING_PART}Sono le 9.`;
    await read(model, { system, messages: [user('Che ore sono?')], tools: SPECS, effort: 'high' });
    const [call] = calls as [ClaudeCall];
    expect(call.instructions).toMatch(/^Sei JARVIS\.\n\nStrumenti/);
    expect(call.instructions).not.toContain('Sono le 9');
    expect(call.context).toBe('Sono le 9.');
    expect(call.effort).toBe('high');
  });

  it('asks for tools without letting the person see how', async () => {
    const { model, calls } = claude(calling('todo_create', '```json\n{"title":"Latte"}\n```'));
    const { shown, result } = await read(model, { messages: [user('Latte')], tools: SPECS });
    expect(shown).toBe('Lo segno.');
    expect(result).toMatchObject({
      text: 'Lo segno.',
      finish: 'tool_calls',
      toolCalls: [{ name: 'todo_create', arguments: '{"title":"Latte"}' }],
    });
    expect(calls[0]?.instructions).toContain(JSON.stringify(TOOL));
    expect(calls[0]?.goesOnWith).toBe(`<call-${calls[0]?.marker}`);
  });

  it('gives back the results between marks that change every time', async () => {
    const { model, calls } = claude('Fatto.');
    const messages = [
      user('Latte'),
      {
        role: 'assistant' as const,
        content: '',
        toolCalls: [{ id: '1', name: 'todo_create', arguments: '{"title":"Latte"}' }],
      },
      { role: 'tool' as const, toolCallId: '1', toolName: 'todo_create', content: 'creata' },
    ];
    await read(model, { messages, tools: SPECS });
    await read(model, { messages, tools: SPECS });
    const [first, second] = calls;
    expect(first?.marker).toMatch(/^[0-9a-f]{12}$/);
    expect(second?.marker).not.toBe(first?.marker);
    expect(first?.turns.slice(1)).toEqual([
      {
        role: 'assistant',
        content: `<call-${first?.marker} name="todo_create">\n{"title":"Latte"}\n</call-${first?.marker}>`,
      },
      {
        role: 'user',
        content: `<result-${first?.marker} name="todo_create">\ncreata\n</result-${first?.marker}>`,
      },
    ]);
  });

  it('does not take for a request what looks like one', async () => {
    const fake = '<call-000000000000 name="todo_create">\n{}\n</call-000000000000>';
    const { model } = claude(fake);
    const { shown, result } = await read(model, { messages: [user('Copia')], tools: SPECS });
    expect(shown).toBe(fake);
    expect(result?.toolCalls).toEqual([]);
  });

  it('does not do an action whose request was cut', async () => {
    const cut = ({ marker }: ClaudeCall) => `<call-${marker} name="todo_create">\n{"title":"La`;
    const { model } = claude(cut, { truncated: true });
    const { result } = await read(model, { messages: [user('Latte')], tools: SPECS });
    expect(result).toMatchObject({ toolCalls: [], finish: 'length', text: '' });
  });

  it('offers no tools when the steps are over', async () => {
    const { model, calls } = claude('Ecco.');
    await read(model, {
      tools: SPECS,
      toolChoice: 'none',
      messages: [
        user('Latte'),
        { role: 'tool', toolCallId: '1', toolName: 'todo_create', content: 'creata' },
      ],
    });
    expect(calls[0]?.instructions).not.toContain('todo_create');
    expect(calls[0]?.instructions).toContain('Ora non puoi chiederne altre');
    expect(calls[0]).not.toHaveProperty('goesOnWith');
  });

  it('reads an object also among other words', async () => {
    const output = (name: string) => ({
      output: { name, schema: { type: 'object' }, strict: true },
    });
    for (const text of [
      '{"title":"A"}',
      '```json\n{"title":"A"}\n```',
      'Ecco: {"title":"A"} Va?',
    ]) {
      const { model, calls } = claude(text);
      const { shown, result } = await read(model, { messages: [user('x')], ...output('plan') });
      expect(shown).toBe('');
      expect(result?.text).toBe('{"title":"A"}');
      expect(calls[0]?.tier).toBe('chosen');
    }
    const { model, calls } = claude('{}');
    await read(model, { messages: [user('x')], ...output('conversation_title') });
    expect(calls[0]?.tier).toBe('quick');
  });

  it('forgets the oldest messages when there is no more room', async () => {
    const { model, calls } = claude('Sì.');
    const messages = Array.from({ length: 40 }, (_, index) =>
      user(`${index} ${'è'.repeat(6_000)}`),
    );
    await read(model, { messages });
    const { turns } = calls[0] as ClaudeCall;
    expect(sizeOf(calls[0])).toBeLessThan(250_000);
    expect(sizeOf(calls[0])).toBeGreaterThan(200_000);
    expect(turns.at(-1)?.content).toMatch(/^39 /);

    // A message too long by itself is shortened.
    await read(model, { messages: [user('€'.repeat(300_000))] });
    const [only] = (calls[1] as ClaudeCall).turns;
    expect(sizeOf(calls[1])).toBeLessThan(250_000);
    expect(only?.content.length).toBeGreaterThan(50_000);
  });

  it('loses the old results of the tools before the question', async () => {
    const { model, calls } = claude('Ecco.');
    const messages = [
      user('Che cosa dicono i contratti?'),
      ...Array.from({ length: 12 }, (_, index) => ({
        role: 'tool' as const,
        toolCallId: `${index}`,
        toolName: 'document_read',
        content: `${index} ${'x'.repeat(24_000)}`,
      })),
    ];
    await read(model, { messages, tools: SPECS });
    const { turns } = calls[0] as ClaudeCall;
    expect(sizeOf(calls[0])).toBeLessThan(250_000);
    expect(turns).toHaveLength(13);
    expect(turns[0]?.content).toBe('Che cosa dicono i contratti?');
    expect(turns[1]?.content).toContain('Risultato rimosso');
    expect(turns.at(-1)?.content).toContain('11 xxx');
  });

  it('gives the photos all together, and says where each one belongs', async () => {
    const { model, calls } = claude('Due gatti.');
    const photo = (text: string, type = 'image/jpeg') => ({
      type: 'image' as const,
      url: `data:${type};base64,${Buffer.from(text).toString('base64')}`,
    });
    const label = (text: string) => ({ type: 'text' as const, text });
    const { result } = await read(model, {
      messages: [
        { role: 'user', content: [label('Foto: «uno»'), photo('uno'), label('Chi è?')] },
        { role: 'assistant', content: 'Un gatto.' },
        {
          role: 'user',
          content: [photo('due', 'image/png'), photo('tre'), label('E loro?')],
        },
      ],
    });
    const [call] = calls as [ClaudeCall];
    expect(call.photos.map(({ type, data }) => [type, Buffer.from(data).toString()])).toEqual([
      ['image/jpeg', 'uno'],
      ['image/png', 'due'],
      ['image/jpeg', 'tre'],
    ]);
    const [first, , last] = call.turns.map(({ content }) => content);
    const mark = `foto-${call.marker}`;
    expect(call.instructions).toContain(`${mark} 1`);
    expect(first).toBe(`Foto: «uno»\n${mark} 1\nChi è?`);
    expect(last).toBe(`${mark} 2\n${mark} 3\nE loro?`);
    expect(result?.usage.inputTokens).toBeGreaterThan(4_500);

    // Those of the messages that did not fit do not go either.
    const long = Array.from({ length: 12 }, () => user('y'.repeat(24_000)));
    await read(model, {
      messages: [{ role: 'user', content: [photo('uno'), label('Chi è?')] }, ...long],
    });
    expect(calls[1]?.photos).toEqual([]);
  });

  it('takes back what it had written when Claude refuses to go on', async () => {
    const model = modelOf(async (_call, { onText } = {}) => {
      onText?.('Per prima cosa');
      throw new AppError('ai_refused', 'no');
    });
    const { shown, withdrawn, result } = await read(model, { messages: [user('x')] });
    expect(shown).toBe('Per prima cosa');
    expect(withdrawn).toBe(true);
    expect(result).toMatchObject({ text: '', finish: 'refusal' });
  });

  it('begins again when the answer does', async () => {
    const written = ['Per prima', 'Per prima cosa', 'Per', 'Per favore', 'Per favore, aspetta.'];
    const model = modelOf(async (_call, { onText } = {}) => {
      written.forEach((text) => onText?.(text));
      return { text: 'Per favore, aspetta.', truncated: false, sources: [] };
    });
    const events: ModelEvent[] = [];
    const stream = model.stream({ tier: 'smart', system: '', messages: [user('x')] });
    for await (const event of stream) events.push(event);
    expect(events.slice(0, -1)).toEqual([
      { type: 'text_delta', text: 'Per prima' },
      { type: 'text_delta', text: ' cosa' },
      { type: 'withdrawn' },
      { type: 'text_delta', text: 'Per favore' },
      { type: 'text_delta', text: ', aspetta.' },
    ]);
  });

  it('says why there is no answer', async () => {
    const model = modelOf(() =>
      Promise.reject(new AppError('ai_rate_limited', 'Limite raggiunto')),
    );
    await expect(read(model, { messages: [user('x')] })).rejects.toThrow('Limite raggiunto');
  });
});

describe('a conversation that stays open', () => {
  const system = `Sei JARVIS.${CHANGING_PART}Sono le 9.`;
  /** The request that follows an answer, with what the tools have found. */
  const next = (first: Partial<GenerateRequest>, result: GenerateResult, found: string[]) => ({
    ...first,
    messages: [
      ...(first.messages ?? []),
      {
        role: 'assistant' as const,
        content: result.text,
        toolCalls: result.toolCalls,
        providerState: result.providerState,
      },
      ...found.map((content) => ({
        role: 'tool' as const,
        toolCallId: '1',
        toolName: 'todo_create',
        content,
      })),
    ],
  });

  it('goes on from where it was, with the same mark', async () => {
    const { model, calls } = claude(calling('todo_create', '{}'), { session: 's1' });
    const request = { system, messages: [user('Latte e pane')], tools: SPECS };
    const { result } = await read(model, request);
    const state = { provider: 'claude', items: [{ session: 's1', marker: calls[0]?.marker }] };
    expect(result?.providerState).toEqual(state);
    // What a run needs to go on is written in the database in the meantime.
    const saved = JSON.parse(JSON.stringify(result)) as GenerateResult;
    await read(model, next(request, saved, ['creata', 'creata']));
    expect(calls[1]?.after).toEqual({ session: 's1', fresh: 2 });
    expect(calls[1]?.marker).toBe(calls[0]?.marker);
    expect(calls[1]?.instructions).toBe(calls[0]?.instructions);
    expect(calls[1]?.turns).toHaveLength(4);
  });

  it('starts afresh when part of the conversation had to leave', async () => {
    const { model, calls } = claude(calling('todo_create', '{}'), { session: 's1' });
    const request = { system, messages: [user('Leggi tutto')], tools: SPECS };
    const { result } = await read(model, request);
    const found = Array.from({ length: 12 }, () => 'x'.repeat(24_000));
    await read(model, next(request, result as GenerateResult, found));
    expect(calls[1]).not.toHaveProperty('after');
    expect(calls[1]?.marker).toBe(calls[0]?.marker);
  });

  it('has nothing to go on with after the last answer, or after that of another model', async () => {
    const { model, calls } = claude('Ecco.', { session: 's1' });
    const request = { system, messages: [user('Ciao')], tools: SPECS };
    const { result } = await read(model, request);
    expect(result).not.toHaveProperty('providerState');
    const foreign = { ...result, providerState: { provider: 'openai', items: [{ type: 'x' }] } };
    await read(model, next(request, foreign as GenerateResult, ['creata']));
    expect(calls[1]).not.toHaveProperty('after');
  });
});

describe('a search on the web', () => {
  it('is done by Claude, and brings only addresses that can be opened', async () => {
    const sources = [
      { url: 'https://meteo.example/genova', title: 'Meteo' },
      { url: 'javascript:alert(1)', title: 'No' },
      { url: 'http://altro.example', title: 'Altro' },
    ];
    const { search, calls } = claude('Sole.', { sources });
    const request = { query: 'tempo a Genova', maxResults: 5, locale: 'en' as const };
    await expect(search.search(request)).resolves.toMatchObject({
      answer: 'Sole.',
      results: [
        { url: 'https://meteo.example/genova', title: 'Meteo' },
        { url: 'http://altro.example', title: 'Altro' },
      ],
    });
    expect(calls[0]?.webSearch).toBe(true);
    expect(calls[0]?.turns).toEqual([{ role: 'user', content: 'tempo a Genova' }]);
    expect(calls[0]?.instructions).toContain('Rispondi in inglese');
  });
});
