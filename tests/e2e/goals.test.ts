import { AppError } from '@jarvis/shared';
import { API } from '@jarvis/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  App,
  callTool,
  checkPages,
  collectNotices,
  confirm,
  inView,
  press,
  see,
  type,
  type TestUser,
  pick,
} from './support';

let app: App;
beforeAll(async () => {
  app = await App.start();
});
checkPages(() => app);
afterAll(() => app.close());

const step = (key: string, dependsOn: string[] = []) => ({
  key,
  title: `Passo ${key}`,
  agentId: 'personal',
  instructions: `Svolgi ${key}`,
  dependsOn,
  successCriteria: `${key} è completo`,
});
function plan(...steps: ReturnType<typeof step>[]) {
  app.server.model.structured('plan', () => ({ steps }));
  app.server.model.structured('verification', () => ({ passed: true, issues: [] }));
  app.server.model.text(() => 'Ecco il **viaggio** pronto');
}
async function newUser(autonomyMode: 'manual' | 'assisted' = 'assisted'): Promise<TestUser> {
  const user = await app.server.signUp();
  await user.api.call(API.updateSettings, { body: { autonomyMode } });
  return user;
}
async function giveGoal(user: TestUser, objective = 'Organizza un viaggio a Lisbona') {
  const page = await app.open('/activity', user);
  await press(page, 'Nuovo obiettivo');
  await type(page, 'Cosa vuoi ottenere', objective);
  await press(page, 'Affida a JARVIS');
  return page;
}

describe('a goal', () => {
  it('shows its plan, its progress and its result', async () => {
    plan(step('voli'), step('programma', ['voli']));
    app.server.model.reply('Volo alle 9', 'Primo giorno: Alfama');
    const user = await newUser('manual');
    const page = await giveGoal(user);
    const notices = await collectNotices(page);
    await see(page, 'Piano da approvare').waitFor();
    await see(page, 'Passo voli').waitFor();
    await press(page, 'Approva il piano');
    await see(page, /^Completato$/).waitFor();
    await see(page, 'Ecco il viaggio pronto').waitFor();
    await press(page, /^Completato Passo programma/);
    await see(page, 'Riuscito se: programma è completo').waitFor();
    await see(page, 'Primo giorno: Alfama').waitFor();
    // The page of the goal says it all.
    expect(await notices()).toEqual([]);

    await page.goto(`${app.server.url}/notifications`);
    // The formatting of the result has no place in a notification.
    await see(page, 'Ecco il viaggio pronto').waitFor();
    await press(page, /^Obiettivo completato/);
    await see(page, 'Passo voli').waitFor();
    expect(page.url()).toContain('/goals/');
    const { items } = await user.api.call(API.listNotifications, { query: {} });
    expect(items.find((item) => item.title === 'Obiettivo completato')?.readAt).not.toBeNull();
  });

  it('asks before an action, and carries on after the answer', async () => {
    plan(step('nota'));
    app.server.model.reply(
      callTool('todo_create', { title: 'Comprare i biglietti' }),
      'Nota aggiunta',
    );
    const user = await newUser('manual');
    const page = await giveGoal(user, 'Prepara la lista delle cose da fare');
    await press(page, 'Approva il piano');
    await see(page, 'Serve la tua approvazione').waitFor();
    await press(page, 'Approva');
    await see(page, /^Completato$/).waitFor();
    await see(page, 'Nota aggiunta').waitFor();
    const { items } = await user.api.call(API.listTodos, { query: {} });
    expect(items.map((item) => item.title)).toEqual(['Comprare i biglietti']);
  });

  it('goes on in the chat where it was started', async () => {
    plan(step('ricerca'), step('nota', ['ricerca']));
    const user = await newUser('manual');
    app.server.model.reply('Dimmi pure.');
    const page = await app.open('/', user);
    await page
      .getByPlaceholder(/Chiedi o affida/)
      .filter({ visible: true })
      .fill('Ciao');
    await page.keyboard.press('Enter');
    await see(page, 'Dimmi pure.').waitFor();
    let notices = await collectNotices(page);

    const objective = 'Prepara la lista dei biglietti da comprare';
    app.server.model.reply(callTool('goal_start', { objective }), 'Ho cominciato.');
    await page.getByPlaceholder(/Scrivi a JARVIS/).fill('Pensa tu ai biglietti');
    await page.keyboard.press('Enter');
    await press(page, 'Approva');
    await see(page, 'Ho cominciato.').waitFor();
    const goal = page.getByRole('button', { name: new RegExp(objective) });
    await goal.getByText('Piano da approvare').waitFor();
    const work = app.server.model.hold('Appunti di chi lavora', ' finiti');
    app.server.model.reply(
      callTool('todo_create', { title: 'Comprare i biglietti' }),
      'Nota aggiunta',
    );
    await goal.click();
    await press(page, 'Approva il piano');
    await see(page, 'In corso').waitFor();
    await page.goBack();

    await work.started;
    await goal.getByText('In corso').waitFor();
    // What an agent writes for the others is not an answer.
    expect(await page.getByText('Appunti di chi lavora').count()).toBe(0);
    work.release();
    await goal.getByText('Serve la tua approvazione').waitFor();
    const approve = page.getByRole('button', { name: 'Approva', exact: true });
    await expect.poll(() => inView(approve)).toBe(true);
    expect(await notices()).toEqual([]);
    await page.reload();
    notices = await collectNotices(page);
    await approve.waitFor();
    await expect.poll(() => inView(approve)).toBe(true);
    await approve.click();
    await see(page, 'Ecco il viaggio pronto').waitFor();
    await goal.waitFor({ state: 'detached' });
    expect(await notices()).toEqual([]);
  });

  it('tells what it asks only where it is not shown already', async () => {
    plan(step('ricerca'), step('ordine', ['ricerca']));
    const user = await newUser();
    const memory = await user.api.call(API.createMemory, { body: { content: 'Vecchia casa' } });
    const { id: conversationId } = await user.api.call(API.createConversation, { body: {} });
    const research = app.server.model.hold();
    app.server.model.reply(
      callTool('memory_delete', { id: memory.id, content: memory.content }),
      'Fatto',
    );
    const body = { objective: 'Fai ordine nei ricordi', conversationId };
    const { id } = await user.api.call(API.createGoal, { body });
    await research.started;
    const { openStreams } = app.server.container.metrics;
    const connected = async () => (await openStreams.get()).values[0]?.value ?? 0;
    const before = await connected();
    const open = async (path: string, content: string) => {
      const page = await app.open(path, user);
      await see(page, content).waitFor();
      return { page, notices: await collectNotices(page) };
    };
    const [elsewhere, ...showing] = await Promise.all([
      open('/memory', memory.content),
      open(`/chat/${conversationId}`, body.objective),
      open(`/goals/${id}`, body.objective),
      open('/approvals', 'Nessuna richiesta in attesa'),
    ]);
    await expect.poll(connected).toBe(before + 1 + showing.length);
    research.release();

    const notice = elsewhere.page.getByRole('alert');
    await notice.getByText('JARVIS chiede la tua conferma').waitFor();
    for (const { page, notices } of showing) {
      const approve = page.getByRole('button', { name: 'Approva', exact: true });
      await expect.poll(() => inView(approve)).toBe(true);
      expect(await notices()).toEqual([]);
    }
  });

  it('can be stopped, and one that fails says why', async () => {
    plan(step('ricerca'));
    app.server.model.hold();
    const user = await newUser();
    const page = await giveGoal(user);
    await see(page, 'Passo ricerca').waitFor();
    await press(page, 'Ferma l’obiettivo');
    await confirm(page, 'Ferma l’obiettivo');
    await see(page, /^Fermato$/).waitFor();
    await app.server.idle();

    const refusal = new AppError('ai_refused', 'Non posso aiutarti con questo obiettivo');
    app.server.model.structured('plan', () => refusal);
    const failed = await giveGoal(user);
    await see(failed, /^Non riuscito$/).waitFor();
    await see(failed, /^Non posso aiutarti con questo obiettivo$/).waitFor();
  });
});

describe('an automation', () => {
  it('is created, run at once, paused and deleted', async () => {
    const user = await newUser();
    const page = await app.open('/activity', user);
    await page.getByRole('tab', { name: 'Automazioni' }).click();
    await press(page, 'Nuova automazione');
    await type(page, 'Cosa ti devo ricordare', 'Annaffiare le piante');
    await pick(page, 'Ogni settimana');
    await press(page, 'Aggiungi');
    await see(page, 'Annaffiare le piante').click();
    await press(page, 'Esegui adesso');
    // The reminder arrives here too, while the page is open, and the two notices can both be read.
    await Promise.all(
      ['Eseguita', 'Annaffiare le piante'].map((text) =>
        page.getByRole('alert').getByText(text).waitFor(),
      ),
    );
    await see(page, 'Ultime esecuzioni').waitFor();
    await page.goBack();

    const enabled = page.getByRole('switch', { name: 'Attiva: Annaffiare le piante' });
    await enabled.filter({ visible: true }).click();
    const automations = async () => (await user.api.call(API.listAutomations)).items;
    await expect.poll(async () => (await automations())[0]?.enabled).toBe(false);

    await see(page, 'Annaffiare le piante').click();
    await press(page, 'Elimina automazione');
    await confirm(page, 'Elimina');
    await see(page, 'Nessuna automazione').waitFor();
    expect(await automations()).toEqual([]);
    const { items } = await user.api.call(API.listNotifications, { query: {} });
    expect(items[0]).toMatchObject({ kind: 'reminder', body: 'Annaffiare le piante' });
  });

  it('starts when another service calls its secret address', async () => {
    plan(step('riepilogo'));
    app.server.model.reply('Tre ordini nuovi');
    const user = await newUser();
    const page = await app.open('/automations/new', user);
    await page.getByRole('tab', { name: 'Svolgere un compito' }).click();
    await type(page, 'Compito da svolgere', 'Riassumi i nuovi ordini');
    await pick(page, 'Da un altro servizio');
    await press(page, 'Aggiungi');
    const address = await see(page, /^https:.*\/v1\/hooks\//).textContent();
    const { pathname } = new URL(address ?? '');
    const answer = await fetch(app.server.url + pathname, { method: 'POST', body: '{}' });
    expect(answer.ok).toBe(true);
    await app.server.idle();

    await page.goto(`${app.server.url}/activity?view=goals`);
    await press(page, /^Riassumi i nuovi ordini/);
    await see(page, 'Tre ordini nuovi').waitFor();
    // The address is shown only once.
    await page.goto(`${app.server.url}/activity?view=automations`);
    await see(page, 'Riassumi i nuovi ordini').click();
    await see(page, 'Ultime esecuzioni').waitFor();
    expect(await page.getByText('/v1/hooks/').count()).toBe(0);
  });
});

describe('a thing to do', () => {
  it('is written, completed from the home, corrected and deleted', async () => {
    const user = await newUser();
    const page = await app.open('/', user);
    await page.getByRole('link', { name: 'Apri: Cose da fare' }).click();
    await press(page, 'Nuova cosa da fare');
    await type(page, 'Cosa c’è da fare', 'Chiamare il dentista');
    await page.getByRole('switch', { name: 'Con una scadenza' }).click();
    await press(page, 'Aggiungi');
    await see(page, /^Entro: domani/i).waitFor();

    await page.getByRole('tab', { name: 'Home' }).click();
    await page.getByRole('link', { name: 'Apri: Cose da fare' }).waitFor();
    // It is for today: the agenda shows it too.
    await page.getByRole('checkbox', { name: 'Chiamare il dentista' }).first().click();
    await see(page, 'Niente in sospeso').waitFor();

    await page.getByRole('link', { name: 'Apri: Cose da fare' }).click();
    await pick(page, 'Fatte');
    await see(page, 'Chiamare il dentista').click();
    await type(page, 'Cosa c’è da fare', 'Chiamare la dentista');
    await press(page, 'Salva');
    await see(page, 'Chiamare la dentista').click();
    await press(page, 'Elimina');
    await confirm(page, 'Elimina');
    await see(page, 'Qui compariranno le cose già fatte').waitFor();
  });
});
