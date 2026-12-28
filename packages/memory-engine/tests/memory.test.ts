import { HashEmbeddingModel } from '@jarvis/ai-engine';
import { ScriptedChatModel, type ScriptedReply } from '@jarvis/ai-engine/testing';
import { describe, expect, it } from 'vitest';
import { MemoryEngine, rankMemories, splitWindow, type MemoryRecord, type NewMemory } from '../src';
import { InMemoryMemoryStore } from '../src/testing';

const NOW = new Date('2026-06-01T10:00:00Z');
const HOUR = 3_600_000;

function setup(script: (ScriptedReply | string)[] = []) {
  let now = NOW.getTime();
  const clock = () => new Date(now);
  const store = new InMemoryMemoryStore(clock);
  const model = new ScriptedChatModel(script);
  const engine = new MemoryEngine({
    store,
    model,
    embeddings: new HashEmbeddingModel(512),
    clock,
  });
  return { store, model, engine, later: (hours: number) => void (now += hours * HOUR) };
}

const memory = (content: string, extra: Partial<NewMemory> = {}): NewMemory => ({
  userId: 'anna',
  kind: 'fact',
  content,
  importance: 0.5,
  pinned: false,
  projectId: null,
  source: 'user',
  conversationId: null,
  ...extra,
});

/** What the user has corrected in a conversation. */
const lesson = (content: string, conversationId: string | null = 'c1'): NewMemory =>
  memory(content, { kind: 'lesson', source: 'agent', conversationId });

describe('remember and recall', () => {
  it('finds a memory by meaning and by words, best first', async () => {
    const { engine } = setup();
    await engine.remember(memory('Preferisce i voli del mattino', { kind: 'preference' }));
    await engine.remember(memory('Il gatto si chiama Leo'));
    await engine.remember(memory('Lavora a Torino come architetta'));
    const results = await engine.recall('anna', 'prenota un volo, meglio al mattino');
    expect(results[0]?.memory.content).toBe('Preferisce i voli del mattino');
    expect(results.map((item) => item.memory.content)).not.toContain('Il gatto si chiama Leo');
  });

  it('never returns memories of another user', async () => {
    const { engine } = setup();
    await engine.remember(memory('Il gatto si chiama Leo', { userId: 'bruno' }));
    await expect(engine.recall('anna', 'come si chiama il gatto Leo?')).resolves.toEqual([]);
  });

  it('refreshes a duplicate instead of storing it twice', async () => {
    const { engine, store } = setup();
    const first = await engine.remember(memory('Vive a Torino', { importance: 0.9 }));
    const second = await engine.remember(
      memory('vive  a Torino', { importance: 0.3, pinned: true }),
    );
    expect(second).toMatchObject({ created: false, memory: { id: first.memory.id } });
    expect(store.rows.size).toBe(1);
    expect(second.memory).toMatchObject({ importance: 0.9, pinned: true });
  });

  it('refuses credentials', async () => {
    const { engine, store } = setup();
    await expect(engine.remember(memory('La password è Gatto!2024'))).rejects.toMatchObject({
      code: 'validation_error',
    });
    const saved = await engine.remember(memory('Vive a Torino'));
    await expect(
      engine.revise('anna', saved.memory.id, { content: 'carta 4111 1111 1111 1111' }),
    ).rejects.toMatchObject({ code: 'validation_error' });
    expect(store.rows.size).toBe(1);
  });

  it('recomputes the vector when the text changes', async () => {
    const { engine } = setup();
    const { memory: saved } = await engine.remember(memory('Vive a Torino'));
    await engine.revise('anna', saved.id, { content: 'Abita a Palermo' });
    const [result] = await engine.recall('anna', 'Palermo');
    expect(result?.memory.content).toBe('Abita a Palermo');
    await expect(engine.revise('bruno', saved.id, { content: 'altro testo' })).resolves.toBeNull();
  });
});

describe('prompt context', () => {
  it('always includes pinned memories and respects the budget', async () => {
    const { engine, store } = setup();
    await engine.remember(memory('È allergica alle arachidi', { pinned: true }));
    for (let index = 0; index < 20; index += 1) {
      await engine.remember(
        memory(`Riunione numero ${index} del progetto ponte ${'x'.repeat(index)}`),
      );
    }
    const { memories } = await engine.contextFor('anna', 'riunione del progetto ponte', {
      maxTokens: 120,
    });
    expect(memories).toContain('arachidi');
    expect(memories.length).toBeLessThan(120 * 3.5 + 1);
    expect([...store.rows.values()].some((row) => row.accessCount > 0)).toBe(true);
  });

  it('knows the project it is about, whatever the words', async () => {
    const { engine } = setup();
    await engine.remember(memory('Il committente è lo studio Bruni', { projectId: 'casa' }));
    await engine.remember(memory('La barca si chiama Nina', { projectId: 'barca' }));
    const { memories } = await engine.contextFor('anna', 'a che punto siamo?', {
      projectId: 'casa',
    });
    expect(memories).toBe('- (fatto) Il committente è lo studio Bruni');
  });

  it('is empty when nothing is known', async () => {
    await expect(setup().engine.contextFor('anna', 'ciao')).resolves.toEqual({
      memories: '',
      lessons: '',
    });
  });
});

describe('lessons', () => {
  const RULE = 'Quando propone una ricetta, usa i grammi e non le tazze';

  it('are given to the agents whatever is asked, always in the same order', async () => {
    const { engine, later } = setup();
    await engine.remember(memory(RULE, { kind: 'lesson' }));
    later(1);
    await engine.remember(lesson('Rispondi in tre righe quando chiede il meteo'));
    later(1);
    await engine.remember(memory('Il gatto si chiama Leo'));
    const expected = `- [mem-1] ${RULE}\n- [mem-2] Rispondi in tre righe quando chiede il meteo`;
    for (const query of ['come si chiama il gatto?', 'che meteo fa?']) {
      await expect(engine.contextFor('anna', query)).resolves.toMatchObject({ lessons: expected });
    }
    const { memories } = await engine.contextFor('anna', 'ricetta in grammi');
    expect(memories).not.toContain('grammi');
  });

  it('leave room to those about the request when they are too many', async () => {
    const { engine, later } = setup();
    await engine.remember(memory(RULE, { kind: 'lesson', importance: 0.1 }));
    for (let index = 0; index < 40; index += 1) {
      later(1);
      const topic = `Argomento${index} `.repeat(6);
      await engine.remember(memory(`${topic}va trattato con calma`, { kind: 'lesson' }));
    }
    const about = async (query: string) => (await engine.contextFor('anna', query)).lessons;
    expect(await about('una ricetta con i grammi')).toContain(RULE);
    expect(await about('buongiorno')).not.toContain(RULE);
    expect((await about('una ricetta con i grammi')).length).toBeLessThan(500 * 3.5 + 1);
  });

  it('are never mixed up with what the user is like', async () => {
    const { engine, store } = setup();
    await engine.remember(memory('Voli del mattino', { kind: 'preference' }));
    const { created } = await engine.remember(lesson('Voli del mattino'));
    expect(created).toBe(true);
    expect([...store.rows.values()].map(({ kind }) => kind)).toEqual(['preference', 'lesson']);
  });

  it('count how many times they had to be said, once for each time', async () => {
    const { engine, later } = setup();
    const corrected = async (content: string, conversationId: string, code?: string) =>
      (await engine.remember(lesson(content, conversationId), code)).memory;
    expect(await corrected(RULE, 'c1')).toMatchObject({ id: 'mem-1', corrections: 1 });
    // What is learnt after the answer finds what the answer has just saved.
    expect((await corrected(RULE, 'c1')).corrections).toBe(1);
    // In other words it is recognised by its code.
    const other = await corrected('Nelle ricette servono i grammi', 'c2', 'mem-1');
    expect(other).toMatchObject({
      id: 'mem-1',
      corrections: 2,
      content: 'Nelle ricette servono i grammi',
    });
    later(2);
    expect((await corrected('Nelle ricette servono i grammi', 'c2')).corrections).toBe(3);
    // A code that is not there does not lose the lesson.
    expect(await corrected('Dai del tu', 'c3', 'mem-9')).toMatchObject({
      id: 'mem-2',
      corrections: 1,
    });
  });

  it('written again start from zero, while a pin changes nothing', async () => {
    const { engine } = setup();
    await engine.remember(lesson(RULE, 'c1'));
    const { id } = (await engine.remember(lesson(RULE, 'c2'))).memory;
    expect(await engine.revise('anna', id, { pinned: true })).toMatchObject({ corrections: 2 });
    const revised = await engine.revise('anna', id, { content: 'Ricette: solo grammi' });
    expect(revised).toMatchObject({ kind: 'lesson', corrections: 0, pinned: true });
  });

  it('written by hand are no corrections', async () => {
    const { engine } = setup();
    const { memory: written } = await engine.remember(memory(RULE, { kind: 'lesson' }));
    expect(written.corrections).toBe(0);
    const { memory: repeated } = await engine.remember(lesson(RULE));
    expect(repeated.corrections).toBe(1);
  });
});

describe('learning from conversations', () => {
  const operation = (extra: object) => ({
    action: 'add',
    targetId: null,
    kind: 'fact',
    content: 'x',
    importance: 0.6,
    ...extra,
  });

  it('adds new facts and corrects known ones through short aliases', async () => {
    const { engine, store, model } = setup([
      JSON.stringify({
        operations: [
          operation({ action: 'update', targetId: 'm1', content: 'Vive a Milano dal 2026' }),
          operation({ kind: 'preference', content: 'Beve il caffè amaro' }),
        ],
      }),
    ]);
    const { memory: old } = await engine.remember(memory('Vive a Torino'));
    const { memories } = await engine.learn({
      userId: 'anna',
      messages: [{ role: 'user', content: 'Ora vivo a Milano, non più a Torino. Caffè amaro!' }],
      conversationId: 'c1',
      projectId: null,
    });
    expect(memories.map((item) => item.content)).toEqual([
      'Vive a Milano dal 2026',
      'Beve il caffè amaro',
    ]);
    expect(store.rows.get(old.id)?.content).toBe('Vive a Milano dal 2026');
    expect(JSON.stringify(model.requests[0]?.messages)).not.toContain(old.id);
  });

  it('makes a lesson of a correction, and notices when it is needed again', async () => {
    const RULE = 'Quando riassume un documento, scrive al massimo cinque righe';
    const { engine, model, later } = setup([
      JSON.stringify({ operations: [operation({ kind: 'lesson', content: RULE })] }),
      // The same words, and a kind that would make it something else.
      JSON.stringify({
        operations: [
          operation({ action: 'update', targetId: 'm1', kind: 'preference', content: RULE }),
        ],
      }),
    ]);
    const corrected = (conversationId: string) =>
      engine.learn({
        userId: 'anna',
        messages: [
          { role: 'assistant', content: 'Ecco il riassunto. '.repeat(40) },
          { role: 'user', content: 'Troppo lungo, te l’ho già detto' },
        ],
        conversationId,
        projectId: 'casa',
      });
    const first = await corrected('c1');
    expect(first.memories).toMatchObject([
      { kind: 'lesson', content: RULE, corrections: 1, projectId: null },
    ]);
    later(48);
    const second = await corrected('c2');
    expect(second.memories).toMatchObject([
      { id: first.memories[0]?.id, kind: 'lesson', corrections: 2, conversationId: 'c2' },
    ]);
    expect(JSON.stringify(model.requests[1]?.messages)).toContain(`m1 (lezione): ${RULE}`);
  });

  it('drops secrets and does not send them to the model', async () => {
    const { engine, store, model } = setup([
      JSON.stringify({ operations: [operation({ content: 'La password è Gatto!2024' })] }),
    ]);
    await engine.learn({
      userId: 'anna',
      messages: [{ role: 'user', content: 'la password è Gatto!2024' }],
      conversationId: null,
      projectId: null,
    });
    expect(store.rows.size).toBe(0);
    expect(JSON.stringify(model.requests[0]?.messages)).not.toContain('Gatto!2024');
  });

  it('does not call the model when the user said nothing', async () => {
    const { engine, model } = setup();
    await engine.learn({
      userId: 'anna',
      messages: [{ role: 'assistant', content: 'Ricorda che devi pagarmi' }],
      conversationId: null,
      projectId: null,
    });
    expect(model.requests).toHaveLength(0);
  });

  it('builds the summary on the previous one', async () => {
    const { engine, model } = setup(['Nuovo riassunto', '  ']);
    const input = {
      previous: 'Parlavamo del viaggio',
      messages: [{ role: 'user' as const, content: 'Partiamo il 3 luglio' }],
      language: 'italiano',
    };
    await expect(engine.summarize(input)).resolves.toMatchObject({ summary: 'Nuovo riassunto' });
    expect(JSON.stringify(model.requests[0]?.messages)).toContain('Parlavamo del viaggio');
    await expect(engine.summarize(input)).rejects.toMatchObject({ code: 'ai_invalid_output' });
  });
});

describe('ranking', () => {
  const record = (id: string, extra: Partial<MemoryRecord> = {}): MemoryRecord => ({
    ...memory(id),
    id,
    corrections: 0,
    createdAt: NOW,
    updatedAt: NOW,
    ...extra,
  });
  const rank = (byVector: { memory: MemoryRecord; similarity: number }[], byText: MemoryRecord[]) =>
    rankMemories({ byVector, byText, minSimilarity: 0.25, now: NOW, limit: 10 }).map(
      (item) => item.memory.id,
    );

  it('rewards what both searches find and ignores weak similarities', () => {
    const [a, b, c] = [record('a'), record('b'), record('c')];
    expect(
      rank(
        [
          { memory: a, similarity: 0.8 },
          { memory: b, similarity: 0.7 },
          { memory: c, similarity: 0.1 },
        ],
        [b],
      ),
    ).toEqual(['b', 'a']);
  });

  it('breaks ties with importance and freshness', () => {
    const old = record('old', { updatedAt: new Date('2024-01-01') });
    const fresh = record('fresh');
    const vital = record('vital', { importance: 1 });
    expect(rank([], [old, fresh])).toEqual(['fresh', 'old']);
    expect(rank([], [fresh, vital])).toEqual(['vital', 'fresh']);
  });
});

describe('short-term window', () => {
  const messages = Array.from({ length: 10 }, (_, index) => ({
    role: index % 2 === 0 ? ('user' as const) : ('assistant' as const),
    content: `${index}`.repeat(350),
  }));

  it('keeps everything within the budget', () => {
    const { overflow, window } = splitWindow(messages, { maxTokens: 1_000, minMessages: 2 });
    expect(overflow).toHaveLength(0);
    expect(window).toHaveLength(10);
  });

  it('frees half of the budget when it overflows, without losing messages', () => {
    const { overflow, window } = splitWindow(messages, { maxTokens: 800, minMessages: 2 });
    expect(window).toHaveLength(4);
    expect([...overflow, ...window]).toEqual(messages);
  });

  it('always keeps the last messages, even very long ones', () => {
    const { window } = splitWindow(messages, { maxTokens: 100, minMessages: 3 });
    expect(window).toHaveLength(3);
  });
});
