import { API } from '@jarvis/types';
import type { Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { codeOf, stepAt } from '../../apps/backend/src/security/one-time-codes';
import {
  App,
  callTool,
  checkPages,
  collectNotices,
  confirm,
  DESKTOP,
  PASSWORD,
  press,
  see,
  type,
  write,
  type TestUser,
} from './support';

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

describe('the lock', () => {
  it('stops everything with one touch, and nothing starts again until the password', async () => {
    const { model } = app.server;
    const answer = model.hold('C’era una', ' volta.');
    const chat = await app.open('/', user);
    await write(chat, 'Raccontami una storia');
    await see(chat, 'C’era una').waitFor();
    const page = await app.open('/activity', user);
    const notices = await collectNotices(page);
    await press(page, 'Blocca JARVIS');
    await expect.poll(notices).toContain('JARVIS è bloccato. Fermata 1 attività');
    answer.release();

    // The other window has heard it: the answer has stopped there, and it says why.
    await see(chat, 'JARVIS è bloccato: parla e legge').waitFor();
    model.reply(callTool('todo_create', { title: 'Pane' }), 'Non posso: mi ha bloccato.');
    await write(chat, 'Aggiungi il pane alle cose da fare');
    await see(chat, 'Non posso: mi ha bloccato.').waitFor();
    expect((await user.api.call(API.listTodos, {})).items).toEqual([]);

    await page.goto(app.server.url);
    await see(page, /^Bloccato$/)
      .first()
      .waitFor();
    await press(page, 'Sblocca');
    await type(page, 'Password', 'non-è-questa');
    await confirm(page, 'Sblocca');
    await see(page, 'La password non è corretta').waitFor();
    await press(page, 'Sblocca');
    await type(page, 'Password', PASSWORD);
    await confirm(page, 'Sblocca');
    await see(page, 'Pronto').waitFor();

    await chat.getByText('JARVIS è bloccato: parla e legge').waitFor({ state: 'detached' });
    model.reply(callTool('todo_create', { title: 'Pane' }), 'Fatto.');
    await write(chat, 'Riprova');
    await see(chat, 'Fatto.').waitFor();
    expect((await user.api.call(API.listTodos, {})).items).toMatchObject([{ title: 'Pane' }]);
    app.takeProblems();
  });
});

describe('the second factor', () => {
  const signIn = async (page: Page) => {
    await type(page, 'Email', user.user.email);
    await type(page, 'Password', PASSWORD);
    await press(page, 'Accedi');
    await see(page, 'Codice di verifica').waitFor();
  };

  it('is asked on a new device, and a recovery code takes the place of the phone', async () => {
    const page = await app.open('/settings/security', user);
    await press(page, /^Attiva il secondo fattore/);
    await press(page, 'Attiva');
    await type(page, 'Password', PASSWORD);
    await confirm(page, 'Attiva');
    // It stands for the app that makes the codes.
    const secret = (await page.getByText(/^[A-Z2-7]{32}$/).textContent()) ?? '';
    const code = () => codeOf(secret, stepAt(app.server.clock.now()));
    await type(page, 'Codice', code());
    await press(page, 'Attiva');
    const recovery = page.getByText(/^([A-Z2-9]{4}-?){3}\n/);
    const [first = '', ...others] = ((await recovery.textContent()) ?? '').split('\n');
    expect(others).toHaveLength(9);
    await press(page, 'Li ho conservati');
    await see(page, 'Attivo').waitFor();

    const other = await app.open('/login');
    await signIn(other);
    await type(other, 'Codice', '000000');
    await press(other, 'Accedi');
    await see(other, 'Il codice non è giusto').waitFor();
    await type(other, 'Codice', first);
    await press(other, 'Accedi');
    await see(other, /, signore$/).waitFor();

    // The device that was already in is told, and knows how many are left.
    await page.goto(`${app.server.url}/settings/second-factor`);
    await see(page, /^Ne restano 9/).waitFor();
    await press(page, /^Spegni il secondo fattore/);
    await type(page, 'Password', PASSWORD);
    await confirm(page, 'Continua');
    app.server.clock.advance(60_000);
    await type(page, 'Codice', code());
    await confirm(page, 'Spegni');
    await see(page, /^Dopo la password serve anche un codice/).waitFor();
    app.takeProblems();
  });

  it('on a computer is shown to the camera of the phone', async () => {
    const page = await app.open('/settings/second-factor', user, {
      ...DESKTOP,
      isMobile: false,
      hasTouch: false,
    });
    await press(page, 'Attiva');
    await type(page, 'Password', PASSWORD);
    await confirm(page, 'Attiva');
    await page.getByRole('img', { name: /^Inquadra questo codice/ }).waitFor();
    expect(await page.getByRole('button', { name: 'Apri l’app dei codici' }).count()).toBe(0);
  });
});
