import { API } from '@jarvis/types';
import { devices } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { App, checkPages, confirm, DESKTOP, press, see } from './support';

let app: App;
beforeAll(async () => {
  app = await App.start({ overrides: { siriPatience: { waitMs: 3_000, moreMs: 1_000 } } });
});
checkPages(() => app);
afterAll(() => app.close());

/** What the shortcut of an iPhone does with what it has heard. */
const ask = async (path: string, question: string): Promise<string> =>
  (await fetch(app.server.url + path, { method: 'POST', body: question })).text();

it('follows a shortcut while it is made, until Siri can ask, and disconnects it', async () => {
  const user = await app.server.signUp();
  const { userAgent } = devices['iPhone 15'] ?? { userAgent: '' };
  const phone = await app.open('/more', user, { userAgent });
  await press(phone, 'Ehi Siri');
  await see(phone, 'Domanda e risposta a voce, senza aprirlo.').click();
  const created = phone.waitForResponse(
    (response) => response.request().method() === 'POST' && response.url().endsWith('/v1/siri'),
  );
  await press(phone, 'Crea l’indirizzo');
  const { path } = (await (await created).json()) as { path: string };
  // The computer beside it shows the same, and has nothing to copy.
  const computer = await app.open('/settings/siri-ask', user, DESKTOP);
  const both = [phone, computer];
  for (const page of both) await see(page, 'Aspetto le prime parole dal comando.').waitFor();
  await see(phone, `${app.server.url}/…`).waitFor();
  expect(await computer.getByRole('button', { name: 'Copia e apri Comandi Rapidi' }).count()).toBe(
    0,
  );
  expect(await phone.getByText(path).count()).toBe(0);

  expect(await (await fetch(app.server.url + path)).text()).toContain('in Metodo scelga POST');
  const wrong = 'Ci siamo quasi: il metodo è ancora «GET». Rifai i passi 11 e 12.';
  for (const page of both) await see(page, wrong).waitFor();
  await see(phone, 'Accanto a «Metodo» tocca «GET» e scegli «POST».').waitFor();
  expect(await ask(path, 'Mi senti?')).toContain('Ha detto: «Mi senti?»');
  for (const page of both) await see(page, 'Funziona: JARVIS ti ha sentito.').waitFor();

  app.server.model.reply('Sono le nove, signore.');
  expect(await ask(path, 'Che ore sono?')).toBe('Sono le nove, signore.');
  for (const page of both) {
    // What a screen reader has been told stays in a place of its own.
    const told = page.getByText('Funziona: JARVIS ti ha sentito.').and(page.locator('[dir]'));
    await told.waitFor({ state: 'detached' });
    await see(page, 'Comando collegato').waitFor();
  }
  const { items } = await user.api.call(API.listConversations, { query: {} });
  expect(items.map(({ title }) => title)).toEqual(['Che ore sono?']);

  // Without the phone in hand, it is closed from the computer.
  await computer.goto(`${app.server.url}/settings/security`);
  await see(computer, 'Comando di Siri').click();
  await press(computer, 'Scollega');
  await confirm(computer, 'Scollega');
  await computer.getByRole('alert').getByText('Comando scollegato').waitFor();
  await see(phone, 'Tocca «Crea l’indirizzo».').waitFor();
  expect(await ask(path, 'Che ore sono?')).toContain('non è più collegato a JARVIS');
});
