import { API } from '@jarvis/types';
import type { Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  App,
  callTool,
  checkPages,
  confirm,
  pick,
  press,
  see,
  type,
  type TestUser,
} from './support';

let app: App;
let user: TestUser;
beforeAll(async () => {
  app = await App.start();
});
checkPages(() => app);
afterAll(() => app.close());

/** What the week says of a day, for example `mercoledì 7 maggio, 1 cosa in agenda`. */
const dayOf = (page: Page, name: string) =>
  page.getByRole('radio', { name, exact: true }).filter({ visible: true });

describe('the agenda', () => {
  it('holds an appointment that repeats, moves one of them and deletes the others', async () => {
    user = await app.server.signUp();
    const page = await app.open('/agenda?day=2031-05-07', user);
    await see(page, 'Mercoledì 7 maggio').waitFor();
    await see(page, 'Niente in agenda').waitFor();
    await press(page, 'Nuovo impegno');
    await type(page, 'Cosa', 'Corso di inglese');
    await press(page, 'Inizio, Ora +');
    await pick(page, 'Ogni settimana');
    await press(page, 'Aggiungi');
    await page.getByRole('alert').getByText('Aggiunto: mercoledì 7 maggio').waitFor();
    await dayOf(page, 'mercoledì 7 maggio, 1 cosa in agenda').waitFor();
    await see(page, '10:00').waitFor();

    await press(page, 'Settimana successiva');
    await dayOf(page, 'mercoledì 14 maggio, 1 cosa in agenda').waitFor();
    await press(page, /Corso di inglese/);
    await see(page, 'mercoledì 14 maggio 2031').waitFor();
    await press(page, 'Inizio, Ora +');
    await press(page, 'Salva');
    await confirm(page, 'Solo quello di 14 mag');
    await see(page, '11:00').waitFor();
    await press(page, 'Settimana precedente');
    await see(page, '10:00').waitFor();

    await press(page, /Corso di inglese/);
    await see(page, 'mercoledì 7 maggio 2031').waitFor();
    await press(page, 'Elimina impegno');
    await confirm(page, 'Tutti');
    await see(page, 'Niente in agenda').waitFor();
    await press(page, 'Settimana successiva');
    // The one that was moved has become an appointment of its own.
    await see(page, '11:00').waitFor();
    await press(page, 'Settimana successiva');
    await dayOf(page, 'mercoledì 21 maggio, niente in agenda').waitFor();
  });

  it('is put in order by JARVIS, and changes under the eyes of who looks at it', async () => {
    user = await app.server.signUp();
    const { model } = app.server;
    const page = await app.open('/agenda?day=2031-05-07', user);
    await see(page, 'Niente in agenda').waitFor();
    model.reply(
      callTool('agenda_read', { from: '2031-05-07', days: 1 }),
      callTool('appointment_create', {
        title: 'Relazione per il cliente',
        start: '2031-05-07T09:00',
        end: '2031-05-07T11:00',
      }),
      'Ho riservato la mattina alla relazione.',
    );
    await press(page, 'Organizza');
    await see(page, 'Ho riservato la mattina alla relazione.').waitFor();
    await see(page, 'Organizzami la giornata di mercoledì 7 maggio.').waitFor();
    await page.goBack();
    await see(page, 'Relazione per il cliente').waitFor();
    await dayOf(page, 'mercoledì 7 maggio, 1 cosa in agenda').waitFor();
  });

  it('tells the day by itself every morning, once it is asked to', async () => {
    user = await app.server.signUp();
    const page = await app.open('/agenda', user);
    await press(page, /^Riepilogo ogni mattina/);
    await see(page, 'Dirmi la giornata').waitFor();
    await press(page, 'Aggiungi');
    await expect.poll(() => page.getByText('Riepilogo ogni mattina').count()).toBe(0);
    const [automation] = (await user.api.call(API.listAutomations)).items;
    expect(automation).toMatchObject({
      name: 'Riepilogo della giornata',
      action: { type: 'briefing' },
      trigger: { type: 'cron', expression: '30 7 * * *' },
    });
    await user.api.call(API.runAutomation, { params: { id: automation?.id ?? '' } });
    await page.goto(`${app.server.url}/more`);
    await see(page, 'Il tuo spazio').waitFor();
    await user.api.call(API.runAutomation, { params: { id: automation?.id ?? '' } });
    await page.getByRole('alert').getByText('Riepilogo della giornata').click();
    await page.waitForURL(/\/agenda\?day=\d{4}-\d\d-\d\d$/);
  });
});

describe('a note', () => {
  it('saves itself, however the page is left, is found and is deleted', async () => {
    user = await app.server.signUp();
    const page = await app.open('/notes', user);
    await see(page, 'Nessuna nota').waitFor();
    await press(page, 'Nuova nota');
    await type(page, 'Nota', 'Regali\nMarta: libro di cucina');
    await press(page, 'Fatto');
    await see(page, /Marta: libro di cucina$/).click();
    await see(page, /^Scritta il /).waitFor();
    await type(page, 'Nota', 'Regali di Natale\nMarta: libro di cucina\nLuca: cuffie');
    // The gesture of the phone, which presses no button of the page.
    await page.goBack();
    await see(page, 'Regali di Natale').waitFor();

    await press(page, 'Nuova nota');
    await type(page, 'Nota', 'Codice del cancello: chiederlo a Paolo');
    await press(page, 'Fatto');
    await see(page, /^Codice del cancello/).waitFor();
    await type(page, 'Cerca nelle note', 'cuffie');
    await expect.poll(() => page.getByText(/^Codice del cancello/).count()).toBe(0);
    await see(page, 'Regali di Natale').click();
    await press(page, 'Elimina nota');
    await confirm(page, 'Elimina');
    await see(page, 'Nessuna nota con queste parole').waitFor();
    const { items } = await user.api.call(API.listNotes, { query: {} });
    expect(items.map(({ text }) => text)).toEqual(['Codice del cancello: chiederlo a Paolo']);
  });
});
