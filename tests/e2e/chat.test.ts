import { AppError } from '@jarvis/shared';
import { API } from '@jarvis/types';
import type { Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, callTool, checkPages, press, see, type TestUser } from './support';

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

const write = async (page: Page, text: string) => {
  await page
    .getByPlaceholder(/Scrivi a JARVIS|Chiedi o affida/)
    .filter({ visible: true })
    .fill(text);
  await page.keyboard.press('Enter');
};

describe('a conversation', () => {
  it('starts from the home, shows the tools used and stays in the list', async () => {
    app.server.model.reply(
      callTool('todo_create', { title: 'Comprare il latte' }),
      '**Fatto**, l’ho aggiunto alle cose da fare.',
    );
    const page = await app.open('/', user);
    await write(page, 'Ricordami il latte');
    await see(page, 'l’ho aggiunto alle cose da fare').waitFor();
    await see(page, 'Comando').click();
    await page.getByLabel(/completata$/).waitFor();
    expect(page.url()).toMatch(/\/chat\/[\w-]{36}$/);

    app.server.model.reply('Certo.');
    await write(page, 'Grazie');
    await see(page, 'Certo.').waitFor();
    await page.goto(`${app.server.url}/chats`);
    await page.getByPlaceholder('Cerca nei messaggi').fill('latte');
    await page.getByText('Ricordami il latte').first().click();
    await see(page, 'Certo.').waitFor();
  });

  it('shows the other agents at work, and draws what they found', async () => {
    const chart = {
      type: 'bar',
      title: 'Spese per categoria',
      unit: '€',
      labels: ['Casa', 'Spesa'],
      series: [{ name: 'Totale', values: [1200, 800.5] }],
    };
    app.server.model.reply(
      callTool('agent_ask', { agentId: 'data', task: 'Somma le spese' }),
      callTool('run_javascript', { code: '1200 + 800.5' }),
    );
    const held = app.server.model.hold('Il totale è', ' 2000,5.');
    app.server.model.reply(
      `Hai speso **2.000,50 €**.\n\n\`\`\`chart\n${JSON.stringify(chart)}\n\`\`\``,
    );
    const page = await app.open('/', user);
    await write(page, 'Quanto ho speso?');
    await held.started;
    await see(page, 'Chiedo a Data Analysis: Somma le spese').waitFor();
    await see(page, 'Eseguo codice in un ambiente isolato').waitFor();
    const other = await app.open('/activity', user);
    await see(other, /^Lavoro in più passaggi · /).waitFor();
    held.release();

    await see(page, 'Hai speso 2.000,50 €.').waitFor();
    const drawing = page.getByRole('figure', { name: 'Spese per categoria' });
    await drawing.getByText('800,50').waitFor();
    await drawing.getByRole('button', { name: 'Vedi i dati' }).click();
    await drawing.getByText('Voce').waitFor();
    await see(page, 'Lavoro in più passaggi · Data Analysis · 2 passaggi').click();
    await see(page, 'Eseguo codice in un ambiente isolato').waitFor();
  });

  it('asks before acting, on the phone and on the other devices', async () => {
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'manual' } });
    const phone = await app.open('/', user);
    const other = await app.open('/', user);
    await see(other, 'Niente in corso').waitFor();
    app.server.model.reply(callTool('todo_create', { title: 'Chiamare Anna' }), 'Aggiunto.');
    await write(phone, 'Segna di chiamare Anna');
    await see(phone, 'In attesa della tua decisione').waitFor();
    await see(phone, 'La modalità di autonomia scelta richiede conferma').waitFor();

    await other.getByText('Chiamare Anna').first().waitFor();
    await other.goto(`${app.server.url}/approvals`);
    await press(other, 'Approva');
    await see(phone, 'Aggiunto.').waitFor();
    await see(other, 'Approvata').waitFor();
    const { items } = await user.api.call(API.listTodos, { query: {} });
    expect(items.map(({ title }) => title)).toEqual(['Chiamare Anna']);
  });

  it('does nothing when the answer is no', async () => {
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'manual' } });
    app.server.model.reply(callTool('todo_create', { title: 'Chiamare Anna' }), 'Va bene, lascio.');
    const page = await app.open('/', user);
    await write(page, 'Segna di chiamare Anna');
    await press(page, 'Rifiuta');
    await see(page, 'Va bene, lascio.').waitFor();
    await see(page, 'Comando').click();
    await page.getByLabel(/rifiutata$/).waitFor();
    const { items } = await user.api.call(API.listTodos, { query: {} });
    expect(items).toEqual([]);
  });

  it('can be stopped while it is being written', async () => {
    const held = app.server.model.hold('Prima parte');
    const page = await app.open('/', user);
    await write(page, 'Raccontami una storia lunga');
    await held.started;
    await see(page, 'Prima parte').waitFor();
    await press(page, 'Interrompi la risposta');
    await page
      .getByRole('button', { name: 'Interrompi la risposta' })
      .waitFor({ state: 'detached' });
    app.server.model.reply('Eccomi.');
    await write(page, 'Ci sei?');
    await see(page, 'Eccomi.').waitFor();
  });

  it('continues after a reload, from where it was', async () => {
    const held = app.server.model.hold('Prima parte', ', poi la fine.');
    const page = await app.open('/', user);
    await write(page, 'Raccontami una storia');
    await see(page, 'Prima parte').waitFor();
    await page.reload();
    await see(page, 'Prima parte').waitFor();
    held.release();
    await see(page, 'Prima parte, poi la fine.').waitFor();
  });

  it('explains a failure and tries again', async () => {
    app.server.model.reply({
      error: new AppError('ai_unavailable', 'Il servizio AI non risponde', { retryable: false }),
    });
    const page = await app.open('/', user);
    await write(page, 'Ciao');
    await see(page, 'La risposta si è interrotta').waitFor();
    app.server.takeErrors();
    app.server.model.reply('Ora funziona.');
    await press(page, 'Riprova');
    await see(page, 'Ora funziona.').waitFor();
    await expect(page.getByText('La risposta si è interrotta').count()).resolves.toBe(0);
  });

  it('keeps a message that could not be sent', async () => {
    const page = await app.open('/', user);
    app.server.model.reply('Benvenuto.');
    await write(page, 'Ciao');
    await see(page, 'Benvenuto.').waitFor();
    await page.context().setOffline(true);
    await write(page, 'Sei lì?');
    await see(page, 'Messaggio non inviato').waitFor();
    await page.context().setOffline(false);
    app.server.model.reply('Sì, eccomi.');
    await press(page, 'Riprova');
    await see(page, 'Sì, eccomi.').waitFor();
    app.takeProblems();
  });

  it('shows where a link goes, loads no pictures and runs no code', async () => {
    app.server.model.reply(
      [
        'Leggi [la banca](https://esempio.test/furto?dati=segreti).',
        '![foto](https://esempio.test/spia.png)',
        '<img src=x onerror="window.colpito = true"><script>window.colpito = true</script>',
      ].join('\n\n'),
    );
    const page = await app.open('/', user);
    const asked: string[] = [];
    page.on('request', (request) => asked.push(request.url()));
    await write(page, 'Ciao');
    // Its words are also in the sentence for the screen reader, which cannot be seen.
    await page.getByRole('link', { name: 'la banca' }).click();
    await see(page, 'https://esempio.test/furto?dati=segreti').waitFor();
    await press(page, 'Annulla');
    expect(await page.evaluate(() => 'colpito' in window)).toBe(false);
    expect(asked.filter((url) => url.includes('esempio.test'))).toEqual([]);
  });
});

it('shows what JARVIS has just done in the lists that were already open', async () => {
  const user = await app.server.signUp();
  const page = await app.open('/activity?view=todos', user);
  await see(page, 'Niente in sospeso').waitFor();
  app.server.model.reply(callTool('todo_create', { title: 'Comprare il latte' }), 'Fatto.');
  await page.getByRole('tab', { name: 'Chat' }).click();
  await press(page, 'Nuova chat');
  await page.getByPlaceholder('Scrivi a JARVIS').fill('Ricordati il latte');
  await press(page, 'Invia');
  await see(page, 'Fatto.').waitFor();
  await press(page, 'Indietro');
  await page.getByRole('tab', { name: 'Attività' }).click();
  await see(page, 'Comprare il latte').waitFor();
});
