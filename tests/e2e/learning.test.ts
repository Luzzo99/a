import { AppError } from '@jarvis/shared';
import { API } from '@jarvis/types';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  App,
  callTool,
  checkPages,
  confirm,
  collectNotices,
  press,
  see,
  textIn,
  type TestUser,
  type,
  write,
} from './support';

/** JARVIS learns from what it gets wrong, and proposes what it notices. */

let app: App;
let user: TestUser;
beforeAll(async () => {
  app = await App.start();
});
beforeEach(async () => {
  user = await app.server.signUp();
});
checkPages(() => app);
afterAll(() => app.close());

const sql = (text: string, ...params: unknown[]) =>
  app.server.db.query(text, [user.user.id, ...params]);
const LATER = 'Non ora';

describe('a correction', () => {
  it('gets another answer, and what was learnt is used in the next conversation', async () => {
    const { model } = app.server;
    model.reply('Serve una tazza di farina, poi due tazze di latte.');
    const { conversationId } = await app.server.say(user, 'Come si fanno le crêpes?');
    const page = await app.open(`/chat/${conversationId}`, user);
    const notices = await collectNotices(page);
    await press(page, 'Correggi');
    await see(page, 'Che cosa non va in questa risposta?').waitFor();
    await press(page, 'Altro');
    await type(page, 'Che cosa deve cambiare?', 'Usa i grammi');
    model.reply(
      callTool('memory_save', { content: 'Nelle ricette usa i grammi', kind: 'lesson' }),
      'Servono 125 g di farina e 250 ml di latte.',
    );
    await confirm(page, 'Correggi');
    await see(page, 'Servono 125 g di farina e 250 ml di latte.').waitFor();
    await see(page, 'Usa i grammi').waitFor();
    await see(page, /^Correzione/).waitFor();
    expect(await notices()).toEqual([]);

    // Every lesson can be read, changed and forgotten.
    await page.goto(`${app.server.url}/memory`);
    await page.getByRole('radio', { name: 'Lezioni' }).click();
    await see(page, 'Nelle ricette usa i grammi').click();
    await see(page, /^Nasce da una tua correzione/).waitFor();

    await page.goto(app.server.url);
    model.reply('Tre etti a testa.');
    await write(page, 'Quanta pasta per quattro?');
    await see(page, 'Tre etti a testa.').waitFor();
    expect(model.agentRequests.at(-1)?.system).toContain('Nelle ricette usa i grammi');
  });

  it('without a word is enough, and one that fails can be sent again', async () => {
    const { model } = app.server;
    model.reply('Una spiegazione molto lunga.');
    const { conversationId } = await app.server.say(user, 'Che cos’è un fotone?');
    const page = await app.open(`/chat/${conversationId}`, user);
    model.reply({ error: new AppError('ai_refused', 'Non posso rispondere') });
    await press(page, 'Correggi');
    await press(page, 'È troppo lunga');
    await confirm(page, 'Correggi');
    await see(page, 'Non posso rispondere').waitFor();
    model.reply('Un granello di luce.');
    await press(page, 'Riprova');
    await see(page, 'Un granello di luce.').waitFor();
    await see(page, 'Correzione: troppo lunga').waitFor();
    expect(textIn(model.agentRequests.at(-1))).toContain('è troppo lunga');
  });
});

describe('a suggestion', () => {
  it('brings back a goal that has stopped, and goes on from there', async () => {
    const { model } = app.server;
    model.structured('plan', () => new AppError('ai_refused', 'Piano non riuscito'));
    await user.api.call(API.createGoal, {
      body: { objective: 'Organizza la festa di Marta', mode: 'autonomous' },
    });
    await app.server.idle();
    const page = await app.open('/', user);
    await see(page, 'Riprendiamo «Organizza la festa di Marta»?').waitFor();
    await press(page, "Vedi l'obiettivo");
    model.structured('plan', () => ({
      steps: [
        {
          key: 'menu',
          title: 'Scegliere il menu',
          agentId: 'personal',
          instructions: 'Proponi un menu',
          dependsOn: [],
          successCriteria: 'Il menu è completo',
        },
      ],
    }));
    model.structured('verification', () => ({ passed: true, issues: [] }));
    model.reply('Torta al cioccolato');
    await press(page, 'Riprendi da dove si è fermato');
    await see(page, /^Completato$/).waitFor();
    await see(page, 'Torta al cioccolato').waitFor();
    await press(page, 'Indietro');
    await see(page, /^Obiettivo · Fatto/).waitFor();
    await see(page, 'Suggerimenti').waitFor({ state: 'detached' });
  });

  it('takes up a project again, with what is written in it', async () => {
    const project = await user.api.call(API.createProject, { body: { name: 'Trasloco' } });
    await user.api.call(API.createTodo, {
      body: { title: 'Chiamare i traslocatori', projectId: project.id },
    });
    const old = new Date(Date.now() - 22 * 86_400_000);
    await sql('update projects set updated_at = $2 where user_id = $1', old);
    await sql('update todos set updated_at = $2 where user_id = $1', old);
    const page = await app.open('/', user);
    await see(page, '«Trasloco» è fermo da 3 settimane').waitFor();
    app.server.model.reply('Il prossimo passo è chiamare i traslocatori.');
    await press(page, 'Riprendi');
    await see(page, 'Il prossimo passo è chiamare i traslocatori.').waitFor();
    const { system } = app.server.model.agentRequests.at(-1)!;
    expect(system).toContain('Trasloco');
    expect(system).toContain('Chiamare i traslocatori');
    await press(page, 'Indietro');
    await see(page, 'Pronto').waitFor();
    await see(page, 'Suggerimenti').waitFor({ state: 'detached' });
  });

  it('changes what JARVIS may do only after a yes, and is put aside with one press', async () => {
    const { runId } = await app.server.say(user, 'Ciao');
    for (const [tool, title] of [
      ['computer_code', 'Programmare sul computer'],
      ['device_calendar_create', 'Scrivere nel calendario'],
    ]) {
      await sql(
        `insert into approvals (user_id, run_id, agent_id, call_id, position, tool, tool_title, risk,
           reason, summary, args, grant_scopes, status, expires_at, created_at)
         select $1, $2, 'personal', $3 || n, n, $3, $4, 'write_external',
           'mode_requires_confirmation', $4, '{}', '{}', 'approved', now(), now()
         from generate_series(1, 6) n`,
        runId,
        tool,
        title,
      );
    }
    const rules = async () =>
      (await user.api.call(API.listTools)).items.filter(({ rule }) => rule).map(({ rule }) => rule);
    const page = await app.open('/', user);
    const notices = await collectNotices(page);
    const ask = page.getByRole('button', { name: 'Non chiedere più', exact: true });
    await expect.poll(() => ask.count()).toBe(2);
    await ask.first().click();
    await see(page, /^JARVIS lo farà senza chiederti conferma\./).waitFor();
    expect(await rules()).toEqual([]);
    await ask.last().click();
    await expect.poll(notices).toContain('Fatto: da ora JARVIS fa così');
    expect(await rules()).toEqual(['always_allow']);
    await expect.poll(() => ask.count()).toBe(1);
    await press(page, LATER);
    await see(page, 'Suggerimenti').waitFor({ state: 'detached' });
    await page.reload();
    await see(page, 'Pronto').waitFor();
    expect(await ask.count()).toBe(0);
    expect(await rules()).toEqual(['always_allow']);
  });
});
