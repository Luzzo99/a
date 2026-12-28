import { API } from '@jarvis/types';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, callTool, checkPages, collectNotices, press, see, type TestUser } from './support';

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

/** Asks something without waiting for the answer. */
async function ask(content: string) {
  const { id } = await user.api.call(API.createConversation, { body: {} });
  await user.api.stream(API.sendMessage, () => undefined, {
    params: { id },
    query: { live: false },
    body: { content },
  });
}
async function giveGoal(objective: string) {
  app.server.model.structured('plan', () => ({
    steps: [
      {
        key: 'voli',
        title: 'Confronta i voli',
        agentId: 'research',
        instructions: 'Trova i voli',
        dependsOn: [],
        successCriteria: 'Ci sono tre voli',
      },
    ],
  }));
  await user.api.call(API.createGoal, { body: { objective, mode: 'autonomous' } });
}

describe('the home', () => {
  it('shows what is going on, and stops it', async () => {
    const answer = app.server.model.hold('C’era una', ' volta.');
    await ask('Raccontami una storia');
    await answer.started;
    const page = await app.open('/', user);
    await see(page, 'Sto lavorando per lei').waitFor();
    await press(page, 'Ferma: Raccontami una storia');
    await see(page, 'Niente in corso').waitFor();
    await see(page, 'Pronto').waitFor();
  });

  it('stops everything with one touch', async () => {
    const answer = app.server.model.hold('C’era una', ' volta.');
    await ask('Raccontami una storia');
    await answer.started;
    const voli = app.server.model.hold('Volo alle 9');
    await giveGoal('Organizza un viaggio a Lisbona');
    await voli.started;
    const page = await app.open('/', user);
    const notices = await collectNotices(page);
    await see(page, 'Sto lavorando a 2 cose').waitFor();
    await see(page, 'Confronta i voli').waitFor();
    await press(page, 'Ferma tutto');
    await see(page, 'Niente in corso').waitFor();
    await expect.poll(notices).toContain('Fermate 2 attività');
    // The history says how it ended, here and in its own page.
    await see(page, /^Obiettivo · Fermato/).waitFor();
    await page.getByRole('link', { name: 'Apri: Cronologia' }).click();
    // The home has the same words, and goes away while the other page comes in.
    await page.getByRole('tab', { name: 'Obiettivi' }).filter({ visible: true }).waitFor();
    await press(page, /^Organizza un viaggio a Lisbona/);
    await see(page, 'Confronta i voli').waitFor();
  });

  it('changes when an action waits for an answer, and keeps what was done', async () => {
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'manual' } });
    const page = await app.open('/', user);
    await see(page, 'Pronto').waitFor();
    app.server.model.reply(callTool('todo_create', { title: 'Chiamare Anna' }), 'Aggiunto.');
    await ask('Segna di chiamare Anna');
    await see(page, 'Aspetto una sua conferma').waitFor();
    await press(page, 'Approva');
    await see(page, 'Pronto').waitFor();
    await see(page, /^Fatto · /).waitFor();
    expect(await see(page, 'Aggiungere l\'attività "Chiamare Anna"').count()).toBe(1);
  });

  it('opens what its instruments read', async () => {
    await user.api.call(API.createMemory, { body: { content: 'Ho un gatto', kind: 'fact' } });
    const page = await app.open('/', user);
    for (const [reading, address, inPage] of [
      ['Autonomia Assistita', '/settings/autonomy', 'Decidi quanto JARVIS può fare da solo.'],
      ['Agenti 11', '/agents', 'Specialisti'],
      ['Memoria 1', '/memory', 'Ho un gatto'],
      [/^Strumenti \d+$/, '/settings/tools', 'Permessi generali'],
    ] as const) {
      await press(page, reading);
      await see(page, inPage).waitFor();
      // The address changes just after the page: before that, going back would leave the app.
      await page.waitForURL(`**${address}`);
      await page.goBack();
    }
  });
});

it('shows how far the projects are', async () => {
  const project = await user.api.call(API.createProject, { body: { name: 'Trasloco' } });
  for (const title of ['Scatole', 'Furgone', 'Bollette']) {
    const todo = await user.api.call(API.createTodo, { body: { title, projectId: project.id } });
    if (title !== 'Furgone') continue;
    await user.api.call(API.updateTodo, { params: { id: todo.id }, body: { completed: true } });
  }
  const page = await app.open('/', user);
  await see(page, '1 di 3 fatte').waitFor();
  await page.getByRole('link', { name: 'Apri: Progetti' }).click();
  // The home has a button with the same name, and goes away in its own time.
  await page.getByRole('button', { name: 'Nuovo progetto' }).waitFor();
  await page.waitForURL('**/projects');
  await expect.poll(() => see(page, '1 di 3 fatte').count()).toBe(1);
  await press(page, /^Trasloco/);
  await see(page, 'Scatole').waitFor();
});
