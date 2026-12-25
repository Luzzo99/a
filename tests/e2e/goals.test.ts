import { AppError } from '@jarvis/shared';
import { API } from '@jarvis/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  App,
  callTool,
  checkPages,
  confirm,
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
    await see(page, 'Piano da approvare').waitFor();
    await see(page, 'Passo voli').waitFor();
    await press(page, 'Approva il piano');
    await see(page, /^Completato$/).waitFor();
    await see(page, 'Ecco il viaggio pronto').waitFor();
    await press(page, /^Completato Passo programma/);
    await see(page, 'Riuscito se: programma è completo').waitFor();
    await see(page, 'Primo giorno: Alfama').waitFor();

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
    await page.getByRole('checkbox', { name: 'Chiamare il dentista' }).click();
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
