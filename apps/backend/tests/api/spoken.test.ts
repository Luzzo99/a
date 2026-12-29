import { AppError } from '@jarvis/shared';
import { API, type RunEvent, type SendMessageRequest } from '@jarvis/types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readMigrations } from '../../src/database/migrator';
import { answerOf, Harness, type TestUser } from '../support/harness';
import { callTool, textIn } from '../support/model';

let server: Harness;
let user: TestUser;
beforeAll(async () => {
  server = await Harness.start();
});
beforeEach(async () => {
  user = await server.signUp({ displayName: 'Anna' });
});
afterEach(async () => {
  server.model.reset();
  await server.idle();
});
afterAll(() => server.close());

const begin = async () => (await user.api.call(API.createConversation, { body: {} })).id;
const send = async (id: string, body: Partial<SendMessageRequest>) => {
  const events: RunEvent[] = [];
  await user.api.stream(API.sendMessage, (event) => events.push(event), {
    params: { id },
    query: { live: true },
    body: { content: '', ...body },
  });
  return events.at(-1);
};
const say = (id: string, content: string, heard: number | null = null) =>
  send(id, { content, spoken: true, heard });
const messagesOf = async (id: string) =>
  (await user.api.call(API.listMessages, { params: { id }, query: {} })).items;
const lastRequest = () => server.model.agentRequests.at(-1);
const TO_LISTEN = 'ascolta la risposta mentre la scrivi';

describe('a message said aloud', () => {
  it('is answered for who listens, until the user goes back to writing', async () => {
    const id = await begin();
    await say(id, 'che tempo fa');
    expect(lastRequest()?.system).toContain(TO_LISTEN);
    expect((await messagesOf(id)).map(({ source }) => source)).toEqual(['text', 'voice']);

    await send(id, { content: 'E domani?' });
    expect(lastRequest()?.system).not.toContain(TO_LISTEN);
    await say(id, 'e dopodomani');
    expect(lastRequest()?.system).toContain(TO_LISTEN);
  });

  it('keeps being answered that way after a confirmation, and when the answer is asked again', async () => {
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'manual' } });
    const id = await begin();
    server.model.reply(callTool('todo_create', { title: 'Pane' }), 'Fatto.');
    const asked = await say(id, 'aggiungi il pane');
    const [approval] = asked?.type === 'run.approval_required' ? asked.approvals : [];
    await user.api.call(API.decideApproval, {
      params: { id: approval!.id },
      body: { decision: 'approve' },
    });
    await server.idle();
    expect(lastRequest()?.messages.at(-1)?.role).toBe('tool');
    expect(lastRequest()?.system).toContain(TO_LISTEN);

    server.model.reply({ error: new AppError('ai_refused', 'Richiesta rifiutata') });
    const failed = await say(id, 'e il latte');
    server.model.reply('Aggiunto anche il latte.');
    await user.api.stream(API.retryRun, () => undefined, {
      params: { id: failed!.runId },
      query: {},
    });
    expect(lastRequest()?.system).toContain(TO_LISTEN);
  });
});

describe('talking over an answer', () => {
  const ANSWER =
    'Ecco come si fa la **carbonara**. Rosola il guanciale, poi sbatti i tuorli con il pecorino. Alla fine unisci tutto fuori dal fuoco.';

  it('tells the model how far the user had listened', async () => {
    const id = await begin();
    server.model.reply(ANSWER);
    await say(id, 'come si fa la carbonara');
    await say(id, 'vai avanti', ANSWER.indexOf(' Alla fine'));
    expect(textIn(lastRequest())).toBe(
      "[L'utente ha cominciato a parlare mentre leggevi la tua ultima risposta: l'ha sentita solo fino a «Rosola il guanciale, poi sbatti i tuorli con il pecorino.». Se ti chiede di continuare, riprendi da lì.]\nvai avanti",
    );
    // It stays said for the messages that follow, and what the user wrote does not change.
    await say(id, 'quanto pepe');
    expect(lastRequest()?.messages.map(({ content }) => content)).toContainEqual(
      expect.stringMatching(/^\[L'utente ha cominciato.*\nvai avanti$/),
    );
    const said = (await messagesOf(id)).filter(({ role }) => role === 'user');
    expect(said.map(({ content }) => content)).toEqual([
      'quanto pepe',
      'vai avanti',
      'come si fa la carbonara',
    ]);
  });

  it('before hearing anything says that too', async () => {
    const id = await begin();
    server.model.reply(ANSWER);
    await say(id, 'come si fa la carbonara');
    await say(id, 'anzi, la gricia', 0);
    expect(textIn(lastRequest())).toBe(
      "[L'utente ha cominciato a parlare prima di sentire la tua ultima risposta.]\nanzi, la gricia",
    );
  });

  it('of a long answer quotes only the last words, whole and harmless', async () => {
    const id = await begin();
    const long = `${'Una frase come tante altre. '.repeat(40)}E qui c'è 😀 «un» <segno> [strano].`;
    server.model.reply(long);
    await say(id, 'racconta');
    // In the middle of an emoji, which is made of two characters.
    await say(id, 'basta', long.indexOf('😀') + 1);
    expect(textIn(lastRequest())).toContain(
      "solo fino a «tante altre. Una frase come tante altre. E qui c'è»",
    );
    server.model.reply(long);
    await say(id, 'racconta di nuovo');
    await say(id, 'ancora', long.length + 500);
    expect(textIn(lastRequest())).toContain("E qui c'è 😀 un segno strano .»");
  });

  it('means nothing when there is no answer before', async () => {
    const id = await begin();
    await say(id, 'ciao', 40);
    expect(textIn(lastRequest())).toBe('ciao');
  });

  it('is not looked for among the memories', async () => {
    const lookUp = vi.spyOn(server.container.memory, 'contextFor');
    const id = await begin();
    server.model.reply(ANSWER);
    await say(id, 'come si fa la carbonara');
    await say(id, 'quanto pepe', 20);
    const asked = lookUp.mock.calls.map(([, query]) => query);
    lookUp.mockRestore();
    expect(asked).toEqual(['come si fa la carbonara', 'quanto pepe']);
  });
});

describe('an answer to what was written', () => {
  const READ = "L'app legge la risposta ad alta voce";
  const systemAfter = async (body: Partial<SendMessageRequest>) => {
    await send(await begin(), body);
    return lastRequest()?.system ?? '';
  };

  it('begins with something to listen to, as long as the answers are read aloud', async () => {
    expect(await systemAfter({ content: 'ciao' })).toContain(READ);
    await server.readAloud(user, false);
    expect(await systemAfter({ content: 'ciao' })).not.toContain(READ);
  });

  it('is only listened to when it was said aloud', async () => {
    const system = await systemAfter({ content: 'ciao', spoken: true });
    expect(system).toContain("L'utente ti ha parlato a voce");
    expect(system).not.toContain(READ);
  });
});

describe('the personality', () => {
  const systemFor = async () => {
    await say(await begin(), 'ciao');
    return lastRequest()?.system ?? '';
  };

  it('is that of a composed assistant, until the user chooses another one', async () => {
    expect(await systemFor()).toMatch(
      /Carattere: impeccabile, calmo e competente.*Dai del Lei all'utente\. Appellativo scelto: «signore»/,
    );
    await user.api.call(API.updateSettings, {
      body: { personality: { style: 'essential', formal: false, address: '' } },
    });
    expect(await systemFor()).toMatch(
      /Carattere: essenziale.*Dai del tu all'utente\. Chiamalo «Anna» solo ogni tanto/,
    );
    // The other settings are as they were.
    const settings = await user.api.call(API.getSettings);
    expect(settings).toMatchObject({ voice: { voice: 'jarvis' }, autonomyMode: 'assisted' });
  });

  it('has a polite form only in Italian', async () => {
    await user.api.call(API.updateMe, { body: { locale: 'en' } });
    const system = await systemFor();
    expect(system).toContain('Appellativo scelto: «sir»');
    expect(system).not.toMatch(/Dai del/);
  });

  it('was not there in the settings already stored', async () => {
    await server.db.query(
      `update user_settings set settings = settings - 'personality' where user_id = $1`,
      [user.user.id],
    );
    const { personality } = await user.api.call(API.getSettings);
    expect(personality).toEqual({ style: 'professional', formal: true, address: 'signore' });
  });

  it('and the voice of who had changed something else become the new ones', async () => {
    const change = readMigrations().find(({ name }) => name === '0013_spoken_answers.sql')!;
    const old = async (personality: object, voice?: object) => {
      const { user, api } = await server.signUp();
      await server.db.query(
        `insert into user_settings (user_id, settings) values ($1, $2)
         on conflict (user_id) do update set settings = excluded.settings`,
        [user.id, JSON.stringify({ personality, ...(voice && { voice }) })],
      );
      return api;
    };
    const plain = { style: 'friendly', formal: false, address: '' };
    const asked = await old(plain, { voice: 'marin', speakReplies: false, speed: 1.25 });
    const captain = await old({ ...plain, address: 'capitano' });
    await server.db.transaction((tx) => tx.script(change.sql));
    expect(await asked.call(API.getSettings)).toMatchObject({
      personality: { style: 'friendly', formal: true, address: 'signore' },
      voice: { voice: 'marin', speakReplies: true, speed: 1.25 },
    });
    expect((await captain.call(API.getSettings)).personality).toEqual({
      ...plain,
      address: 'capitano',
    });
  });

  it('gives his own voice to who had the one that was there before', async () => {
    const change = readMigrations().find(({ name }) => name === '0014_voice_of_jarvis.sql')!;
    const after = async (voice: string) => {
      const { api } = await server.signUp();
      await api.call(API.updateSettings, {
        body: { voice: { voice: 'm3', speakReplies: false, speed: 0.75 } },
      });
      await server.db.query(
        `update user_settings set settings = jsonb_set(settings, '{voice,voice}', to_jsonb($1::text))
         where settings #>> '{voice,voice}' = 'm3'`,
        [voice],
      );
      await server.db.transaction((tx) => tx.script(change.sql));
      return (await api.call(API.getSettings)).voice;
    };
    expect(await after('m3')).toMatchObject({ voice: 'jarvis', speakReplies: false, speed: 0.75 });
    expect(await after('f2')).toMatchObject({ voice: 'f2', speakReplies: false, speed: 0.75 });
  });

  it('is not for the other agents, whose words JARVIS says again', async () => {
    server.model.reply(
      callTool('agent_ask', { agentId: 'planning', task: 'Prepara un piano di studio' }),
    );
    server.model.reply('Ecco il piano.', 'Il piano è pronto.');
    const last = await say(await begin(), 'fammi un piano');
    expect(answerOf(last!).content).toBe('Il piano è pronto.');
    const [mine, theirs] = server.model.agentRequests;
    expect(mine?.system).toContain('Carattere:');
    expect(theirs?.system).toContain('Un altro agente di JARVIS');
    expect(theirs?.system).not.toContain('Carattere:');
    expect(theirs?.system).not.toContain(TO_LISTEN);
  });
});
