import { API } from '@jarvis/types';
import type { Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { App, checkPages, confirm, EXTERNAL_AI, press, see, type } from './support';

let app: App;
beforeAll(async () => {
  app = await App.start(EXTERNAL_AI);
});
checkPages(() => app);
afterAll(() => app.close());

const composer = (page: Page) =>
  page.getByPlaceholder(/Scrivi a JARVIS|Chiedi o affida/).filter({ visible: true });
const write = async (page: Page, text: string) => {
  await composer(page).fill(text);
  await page.keyboard.press('Enter');
};
const needed = 'Per rispondere, JARVIS ha bisogno del tuo consenso.';

describe('the consent to the use of the AI', () => {
  it('is asked by itself only once, and then where it is needed', async () => {
    const user = await app.server.signUp({ consent: false });
    const page = await app.open('/', user);
    await see(page, 'Per risponderti usa OpenAI').waitFor();
    await press(page, 'Non ora');
    await see(page, needed).waitFor();
    expect(await composer(page).count()).toBe(0);

    await page.reload();
    await see(page, needed).waitFor();
    await see(page, 'Obiettivi in corso').waitFor();
    expect(new URL(page.url()).pathname).toBe('/');

    // What needs an answer of JARVIS leads to the question.
    await page.goto(`${app.server.url}/goals/new`);
    await type(page, 'Cosa vuoi ottenere', 'Organizza il trasloco');
    await press(page, 'Affida a JARVIS');
    await see(page, 'Per risponderti usa OpenAI').waitFor();
    expect(app.takeProblems()).toEqual([expect.stringContaining('403')]);
    await press(page, 'Acconsento');
    // The words already written are still there.
    await press(page, 'Affida a JARVIS');
    await see(page, 'Risultato').waitFor();
    expect((await user.api.call(API.getMe)).aiConsentAt).not.toBeNull();
  });

  it('can be withdrawn, and an answer in progress stops', async () => {
    const user = await app.server.signUp();
    const page = await app.open('/', user);
    const answer = app.server.model.hold('C’era una', ' volta.');
    await write(page, 'Raccontami una storia');
    await see(page, 'C’era una').waitFor();

    const settings = await app.open('/settings/privacy', user);
    const consent = settings.getByRole('switch', { name: 'Risposte con OpenAI' });
    expect(await consent.isChecked()).toBe(true);
    await consent.click();
    await confirm(settings, 'Annulla');
    expect(await consent.isChecked()).toBe(true);
    await consent.click();
    await confirm(settings, 'Ritira il consenso');
    await expect.poll(() => consent.isChecked()).toBe(false);
    answer.release();
    await expect.poll(() => page.getByLabel('Interrompi la risposta').count()).toBe(0);
    // This device has never asked: it does so once.
    await page.reload();
    await press(page, 'Non ora');
    await see(page, needed).waitFor();
    await see(page, 'C’era una').waitFor();

    await consent.click();
    await see(settings, 'Per risponderti usa OpenAI').waitFor();
    await press(settings, 'Acconsento');
    await expect.poll(() => consent.isChecked()).toBe(true);
  });
});

describe('an answer that should not have been given', () => {
  it('can be reported from the conversation', async () => {
    const user = await app.server.signUp();
    app.server.mailer.sent.length = 0;
    const page = await app.open('/', user);
    app.server.model.reply('Sei proprio uno sciocco.');
    await write(page, 'Ciao');
    await see(page, 'Sei proprio uno sciocco.').waitFor();
    await press(page, 'Segnala');
    await see(page, /arriva a chi gestisce il server/).waitFor();
    await confirm(page, 'È offensiva o inappropriata');
    await type(page, 'Aggiungi un commento (facoltativo)', 'Mi ha insultato');
    await confirm(page, 'Invia');
    await see(page, 'Segnalazione inviata. Grazie.').waitFor();
    await expect.poll(() => app.server.mailer.sent.length).toBe(1);
    const [mail] = app.server.mailer.sent;
    expect(mail?.to).toBe('assistenza@jarvis.test');
    expect(mail?.text).toContain('Mi ha insultato');
    expect(mail?.text).toContain('Sei proprio uno sciocco.');
  });
});

describe('who runs the server', () => {
  it('can be found before and after signing in', async () => {
    const outside = await app.open('/register');
    await outside.getByRole('link', { name: 'Informativa sulla privacy' }).waitFor();
    await outside.getByRole('link', { name: 'Termini di servizio' }).waitFor();

    const page = await app.open('/more', await app.server.signUp());
    await page
      .context()
      .route('https://jarvis.test/**', (route) => route.fulfill({ body: 'Ecco' }));
    const opened = page.waitForEvent('popup');
    await press(page, 'Informativa sulla privacy');
    expect((await opened).url()).toBe('https://jarvis.test/informativa');
    await see(page, 'Assistenza').waitFor();
  });
});
