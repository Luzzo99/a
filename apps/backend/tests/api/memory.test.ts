import { API } from '@jarvis/types';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { codeOf } from '../support/errors';
import { answerOf, Harness, type TestUser } from '../support/harness';
import { callTool, textIn } from '../support/model';

let server: Harness;
let user: TestUser;
beforeAll(async () => {
  server = await Harness.start();
});
afterEach(async () => {
  server.model.reset();
  await server.idle();
});
afterAll(() => server.close());

const contents = async (owner: TestUser) =>
  (await owner.api.call(API.listMemories, { query: {} })).items.map((item) => item.content);
const add = (owner: TestUser, content: string, extra: object = {}) =>
  owner.api.call(API.createMemory, { body: { content, ...extra } });

describe('what the user says', () => {
  const operation = (content: string, extra: object = {}) => ({
    action: 'add',
    targetId: null,
    kind: 'preference',
    content,
    importance: 0.6,
    ...extra,
  });

  it('is learned in the background and used in other conversations', async () => {
    user = await server.signUp();
    server.model.structured('memory_operations', () => ({
      operations: [operation('Preferisce il treno all’aereo')],
    }));
    const { conversationId } = await server.say(user, 'Se possibile viaggio sempre in treno');
    await server.idle();
    const { items } = await user.api.call(API.listMemories, { query: {} });
    expect(items).toMatchObject([
      { content: 'Preferisce il treno all’aereo', source: 'conversation', conversationId },
    ]);

    server.model.reset();
    await server.say(user, 'Come mi consigli di viaggiare: treno o aereo?');
    expect(server.model.agentRequests[0]?.system).toContain('Preferisce il treno all’aereo');
  });

  it('corrects an old memory instead of adding another one', async () => {
    user = await server.signUp();
    await add(user, 'Abita a Torino', { kind: 'fact' });
    server.model.structured('memory_operations', (request) => {
      const prompt = textIn(request);
      const alias = /(m\d+) \(fatto\): Abita a Torino/.exec(prompt)?.[1];
      return {
        operations: [
          operation('Abita a Genova', { action: 'update', targetId: alias, kind: 'fact' }),
        ],
      };
    });
    await server.say(user, 'Mi sono trasferito: ora abito a Genova e non a Torino');
    await server.idle();
    expect(await contents(user)).toEqual(['Abita a Genova']);
  });

  it('is read once, even when the conversation goes on', async () => {
    user = await server.signUp();
    const read: string[] = [];
    server.model.structured('memory_operations', (request) => {
      read.push(textIn(request).split('Conversazione:')[1] ?? '');
      return { operations: [] };
    });
    const { conversationId } = await server.say(user, 'Mi piace il jazz');
    await server.idle();
    await server.say(user, 'E anche il blues', conversationId);
    await server.idle();
    expect(read).toHaveLength(2);
    expect(read[0]).toContain('jazz');
    expect(read[1]).toContain('blues');
    expect(read[1]).not.toContain('Mi piace il jazz');
  });

  it('is not learned when it contains secrets or when memory is off', async () => {
    user = await server.signUp();
    let asked = 0;
    let transcript = '';
    server.model.structured('memory_operations', (request) => {
      asked += 1;
      transcript = textIn(request);
      return {
        operations: [
          operation('La password del wifi è Zanzibar-1987'),
          operation('La sua carta è 4111 1111 1111 1111'),
        ],
      };
    });
    await server.say(user, 'La mia carta è 4111 1111 1111 1111');
    await server.idle();
    expect(asked).toBe(1);
    expect(transcript).not.toContain('4111 1111');
    expect(await contents(user)).toEqual([]);

    await user.api.call(API.updateSettings, { body: { memoryEnabled: false } });
    await server.say(user, 'Mi piace il mare');
    await server.idle();
    expect(asked).toBe(1);
    // What was said in the meantime is not collected later.
    await user.api.call(API.updateSettings, { body: { memoryEnabled: true } });
    const { items } = await user.api.call(API.listConversations, { query: {} });
    await server.say(user, 'Ciao', items[0]?.id);
    await server.idle();
    expect(transcript).not.toContain('il mare');
  });

  it('is not used in the answers when memory is off', async () => {
    user = await server.signUp();
    await add(user, 'È allergico alle noci', { pinned: true });
    await user.api.call(API.updateSettings, { body: { memoryEnabled: false } });
    server.model.reply(callTool('memory_search', { query: 'allergie' }), 'Non lo so.');
    const { last } = await server.say(user, 'A che cosa sono allergico?');
    expect(answerOf(last).content).toBe('Non lo so.');
    const [first, second] = server.model.agentRequests;
    expect(first?.system).not.toContain('noci');
    expect(JSON.stringify(second?.messages)).not.toContain('noci');
  });
});

describe('what JARVIS has drawn', () => {
  it('is read as a table by who names the conversation and learns from it', async () => {
    user = await server.signUp();
    const chart = { type: 'bar', labels: ['Casa', 'Auto'], series: [{ values: [800, 120] }] };
    server.model.reply(['Ecco le spese:', '```chart', JSON.stringify(chart), '```'].join('\n'));
    const read: string[] = [];
    server.model.structured('conversation_title', (request) => {
      read.push(textIn(request));
      return { title: 'Spese del mese' };
    });
    server.model.structured('memory_operations', (request) => {
      read.push(textIn(request));
      return { operations: [] };
    });
    await server.say(user, 'Quanto ho speso per la casa e per l’auto?');
    await server.idle();
    expect(read).toHaveLength(2);
    for (const text of read) {
      expect(text).toContain('| Casa | 800 |');
      expect(text).not.toContain('series');
    }
  });
});

describe('a long conversation', () => {
  it('is summarised, so that the beginning is not lost and the prompt does not grow', async () => {
    user = await server.signUp();
    const summarised: string[] = [];
    server.model.text((request) => {
      summarised.push(textIn(request));
      return `RIASSUNTO ${summarised.length}: il progetto parte dal punto zero`;
    });
    let id: string | undefined;
    const sizes: number[] = [];
    for (let index = 0; index < 14; index += 1) {
      const text = `Punto ${index}: ${'dettagli del progetto '.repeat(280)}`;
      ({ conversationId: id } = await server.say(user, text, id));
      await server.idle();
      sizes.push(JSON.stringify(server.model.agentRequests.at(-1)).length);
    }
    // Room is made for several messages at a time: a summary for each one would cost too much.
    expect(summarised.length).toBeGreaterThan(1);
    expect(summarised.length).toBeLessThan(7);
    expect(summarised[0]).toContain('Punto 0:');
    // Each summary continues the previous one and reads only what is new.
    expect(summarised[1]).toContain('RIASSUNTO 1');
    expect(summarised[1]).not.toContain('Punto 0:');

    await server.say(user, 'Da dove eravamo partiti?', id);
    const request = server.model.agentRequests.at(-1);
    expect(request?.system).toMatch(/RIASSUNTO \d+: il progetto parte/);
    expect(JSON.stringify(request?.messages)).not.toContain('Punto 0:');
    expect(JSON.stringify(request?.messages)).toContain('Punto 13:');
    expect(sizes.at(-1)).toBeLessThan(Math.max(...sizes) * 1.05);
  });
});

describe('the list', () => {
  it('is searched by meaning and by words, filtered and counted', async () => {
    user = await server.signUp();
    await add(user, 'La figlia si chiama Beatrice', { kind: 'fact' });
    await add(user, 'Non beve caffè dopo le 16', { kind: 'preference' });
    await add(user, 'Ristruttura la casa al mare', { kind: 'project' });
    const search = async (q: string) =>
      (await user.api.call(API.searchMemories, { query: { q } })).items.map(
        (item) => item.memory.content,
      );
    expect((await search('caffè'))[0]).toBe('Non beve caffè dopo le 16');
    expect((await search('beatrice'))[0]).toBe('La figlia si chiama Beatrice');

    const list = await user.api.call(API.listMemories, { query: { kind: 'project' } });
    expect(list.items.map((item) => item.content)).toEqual(['Ristruttura la casa al mare']);
    expect(list.total).toBe(3);
  });

  it('does not store the same thing twice', async () => {
    user = await server.signUp();
    const first = await add(user, 'Preferisce i film in lingua originale', { importance: 0.3 });
    const second = await add(user, '  preferisce i film   in lingua originale ', {
      importance: 0.9,
    });
    expect(second.id).toBe(first.id);
    expect(second.importance).toBe(0.9);
    expect(await contents(user)).toHaveLength(1);
  });

  it('is edited: the new text is found, the old one is not', async () => {
    user = await server.signUp();
    const { id } = await add(user, 'Gioca a tennis il lunedì');
    await user.api.call(API.updateMemory, {
      params: { id },
      body: { content: 'Suona il violoncello il martedì', pinned: true },
    });
    const { items } = await user.api.call(API.searchMemories, { query: { q: 'violoncello' } });
    expect(items[0]?.memory).toMatchObject({ id, pinned: true });
    expect(
      (await user.api.call(API.searchMemories, { query: { q: 'tennis' } })).items.filter((item) =>
        item.memory.content.includes('tennis'),
      ),
    ).toEqual([]);
  });

  it('refuses passwords and card numbers', async () => {
    user = await server.signUp();
    expect(await codeOf(add(user, 'La password della banca è Cavallo!2024'))).toBe(
      'validation_error',
    );
    expect(await codeOf(add(user, 'Carta 5555 5555 5555 4444'))).toBe('validation_error');
    expect(await contents(user)).toEqual([]);
  });

  it('is deleted one at a time or completely, only after a written confirmation', async () => {
    user = await server.signUp();
    const [first] = [await add(user, 'Primo ricordo'), await add(user, 'Seconda informazione')];
    await user.api.call(API.deleteMemory, { params: { id: first.id } });
    expect(await contents(user)).toEqual(['Seconda informazione']);
    const wrong = user.api.call(API.deleteAllMemories, { body: { confirm: 'elimina' as never } });
    expect(await codeOf(wrong)).toBe('validation_error');
    await user.api.call(API.deleteAllMemories, { body: { confirm: 'ELIMINA' } });
    expect(await contents(user)).toEqual([]);
    const { items } = await user.api.call(API.listAudit, { query: {} });
    expect(items.map((entry) => entry.action)).toContain('memory.deleted_all');
  });
});

describe('the tools', () => {
  it('save and find on request', async () => {
    user = await server.signUp();
    server.model.structured('memory_operations', () => ({ operations: [] }));
    server.model.reply(
      callTool('memory_save', { content: 'Il compleanno di Sara è il 4 maggio', kind: 'fact' }),
      'Me lo ricorderò.',
    );
    await server.say(user, 'Ricorda che il compleanno di Sara è il 4 maggio');
    expect(await contents(user)).toEqual(['Il compleanno di Sara è il 4 maggio']);
    server.model.reply(callTool('memory_search', { query: 'compleanno Sara' }), 'Il 4 maggio.');
    await server.say(user, 'Quando è il compleanno di Sara?');
    expect(textIn(server.model.agentRequests.at(-1))).toContain('4 maggio');
  });

  it('list everything a page at a time, and one kind alone', async () => {
    user = await server.signUp();
    await add(user, 'Il gatto si chiama Leo');
    await user.api.call(API.createMemory, {
      body: { kind: 'preference', content: 'Beve il caffè senza zucchero' },
    });
    const listed = async (args: object) =>
      JSON.parse((await server.use(user, 'memory_list', args)).output) as {
        memories: { kind: string; content: string }[];
        nextCursor?: string;
      };
    expect(await listed({})).toMatchObject({
      memories: [
        { content: 'Beve il caffè senza zucchero' },
        { content: 'Il gatto si chiama Leo' },
      ],
    });
    expect((await listed({ kind: 'preference' })).memories).toHaveLength(1);

    for (let index = 0; index < 100; index += 1) {
      await server.container.memoryStore.insert({
        userId: user.user.id,
        kind: 'fact',
        content: `Fatto numero ${index}`,
        importance: 0.5,
        pinned: false,
        corrections: 0,
        projectId: null,
        source: 'user',
        conversationId: null,
        embedding: Array<number>(1536).fill(0.1),
        embeddingModel: 'prova',
      });
    }
    const first = await listed({});
    expect(first.memories).toHaveLength(100);
    const rest = await listed({ cursor: first.nextCursor });
    expect(rest.memories.map(({ content }) => content)).toEqual([
      'Beve il caffè senza zucchero',
      'Il gatto si chiama Leo',
    ]);
    expect(rest.nextCursor).toBeUndefined();
    // Their vectors are not real: whoever computes them again would have work to do.
    await user.api.call(API.deleteAllMemories, { body: { confirm: 'ELIMINA' } });
  });

  it('correct what is no longer true, and find it by what it says now', async () => {
    user = await server.signUp();
    const { id } = await add(user, 'Lavora in una banca di Torino');
    const { asked, output } = await server.use(user, 'memory_update', {
      id,
      content: 'Insegna matematica in un liceo di Milano',
    });
    expect(asked).toEqual([]);
    expect(JSON.parse(output)).toMatchObject({ before: 'Lavora in una banca di Torino' });
    expect(await contents(user)).toEqual(['Insegna matematica in un liceo di Milano']);
    const found = await user.api.call(API.searchMemories, { query: { q: 'liceo matematica' } });
    expect(found.items.map(({ memory }) => memory.id)).toEqual([id]);

    // Not those of others, and never what must not be remembered.
    const other = await server.signUp();
    const theirs = await server.use(other, 'memory_update', { id, content: 'Cambiato da altri' });
    expect(theirs.output).toContain('Nessun ricordo');
    const secret = await server.use(user, 'memory_update', {
      id,
      content: 'La password è Rosa123!',
    });
    expect(secret.status).toBe('failed');
    expect(await contents(user)).toEqual(['Insegna matematica in un liceo di Milano']);
  });

  it('do not work while memory is turned off', async () => {
    user = await server.signUp();
    const { id } = await add(user, 'Il gatto si chiama Leo');
    await user.api.call(API.updateSettings, { body: { memoryEnabled: false } });
    for (const [name, args] of [
      ['memory_list', {}],
      ['memory_update', { id, content: 'Il gatto si chiama Teo' }],
    ] as const) {
      expect((await server.use(user, name, args)).output).toContain('ha disattivato la memoria');
    }
    expect(await contents(user)).toEqual(['Il gatto si chiama Leo']);
  });

  it('do not delete a memory different from the one shown to the user', async () => {
    user = await server.signUp();
    const { id } = await add(user, 'Il gatto si chiama Leo');
    server.model.reply(
      callTool('memory_delete', { id, content: 'Una cosa senza importanza' }),
      'Non ci sono riuscito.',
    );
    const { last } = await server.say(user, 'Dimentica quella cosa');
    if (last.type !== 'run.approval_required') throw new Error('No approval');
    await user.api.call(API.decideApproval, {
      params: { id: last.approvals[0]?.id ?? '' },
      body: { decision: 'approve' },
    });
    await server.idle();
    expect(await contents(user)).toEqual(['Il gatto si chiama Leo']);
  });
});

describe('a change of the embedding model', () => {
  it('computes the vectors again, and nothing is lost meanwhile', async () => {
    user = await server.signUp();
    await add(user, 'Colleziona francobolli del Perù');
    await server.db.query(
      `update memories set embedding_model = 'vecchio-modello', embedding = array_fill(0.1::real, array[1536])::vector
       where user_id = $1`,
      [user.user.id],
    );
    const find = async () =>
      (await user.api.call(API.searchMemories, { query: { q: 'francobolli' } })).items.length;
    // Found by words until the vectors are ready.
    expect(await find()).toBe(1);
    await server.container.scheduler.tick();
    await server.idle();
    const { rows } = await server.db.query<{ embedding_model: string }>(
      'select embedding_model from memories where user_id = $1',
      [user.user.id],
    );
    expect(rows[0]?.embedding_model).not.toBe('vecchio-modello');
    expect(await find()).toBe(1);
  });
});
