import { API } from '@jarvis/types';
import type { Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { App, PASSWORD, SAFARI, checkPages, confirm, press, see, type } from './support';

let app: App;
beforeAll(async () => {
  app = await App.start();
});
checkPages(() => app);
afterAll(() => app.close());

const signIn = async (page: Page, email: string, password: string) => {
  await type(page, 'Email', email);
  await type(page, 'Password', password);
  await press(page, 'Accedi');
};

describe('the account', () => {
  it('is created, left and opened again', async () => {
    const page = await app.open('/');
    await see(page, 'Crea account').click();
    // A touch on the name of a field is enough to write in it.
    await see(page, 'Il tuo nome').click();
    await page.keyboard.type('Anna Bianchi');
    await type(page, 'Email', 'anna@example.com');
    await type(page, 'Password', 'corta');
    await press(page, 'Crea account');
    await see(page, 'La password deve avere almeno').waitFor();
    await type(page, 'Password', PASSWORD);
    await page.getByRole('tab', { name: 'Signora', exact: true }).click();
    await press(page, 'Crea account');
    await see(page, /(Buongiorno|Buon pomeriggio|Buonasera), signora/).waitFor();

    await page.getByRole('tab', { name: 'Altro' }).click();
    await see(page, /^Esci$/).click();
    await confirm(page, 'Esci');
    await see(page, 'Password dimenticata?').waitFor();
    await type(page, 'Email', 'anna@example.com');
    await press(page, 'Accedi');
    await see(page, 'Scrivi la password').waitFor();
    await signIn(page, 'anna@example.com', 'sbagliata-di-sicuro');
    await see(page, 'Email o password non corretti').waitFor();
    await signIn(page, 'anna@example.com', PASSWORD);
    await see(page, /, signora$/).waitFor();
    expect(app.takeProblems().every((problem) => problem.includes('401'))).toBe(true);
  });

  // Only Chromium can be asked to paint a field as one that it has filled in.
  it.skipIf(SAFARI)('keeps its colours when the browser writes a saved password', async () => {
    const page = await app.open('/login');
    const field = page.getByLabel('Email', { exact: true });
    const colors = () =>
      field.evaluate((element) => {
        const { color, webkitTextFillColor, boxShadow } = getComputedStyle(element);
        const box = getComputedStyle(element.parentElement as Element).backgroundColor;
        return { color, box, filled: { color: webkitTextFillColor, box: boxShadow } };
      });
    const { color, box } = await colors();
    const browser = await page.context().newCDPSession(page);
    await browser.send('DOM.enable');
    await browser.send('CSS.enable');
    const { root } = await browser.send('DOM.getDocument');
    const { nodeId } = await browser.send('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: 'input',
    });
    await browser.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['autofill'] });
    expect((await colors()).filled).toEqual({ color, box: `${box} 0px 0px 0px 100px inset` });
  });

  it('goes on with a password after a look at it', async () => {
    const page = await app.open('/login');
    const field = page.getByLabel('Password', { exact: true });
    await field.tap();
    await page.keyboard.type('cavallo');
    await page.getByRole('button', { name: 'Mostra la password' }).tap();
    await page.keyboard.type('-batteria');
    await page.getByRole('button', { name: 'Nascondi la password' }).tap();
    await page.keyboard.type('-42');
    expect(await field.inputValue()).toBe('cavallo-batteria-42');
  });

  it('does not let the browser correct, or have checked elsewhere, a password that is shown', async () => {
    const page = await app.open('/login');
    await press(page, 'Mostra la password');
    const field = page.getByLabel('Password', { exact: true });
    const asked = await field.evaluate((element: HTMLInputElement) => ({
      type: element.type,
      autocapitalize: element.autocapitalize,
      autocorrect: element.getAttribute('autocorrect'),
      spellcheck: element.spellcheck,
    }));
    expect(asked).toEqual({
      type: 'text',
      autocapitalize: 'none',
      autocorrect: 'off',
      spellcheck: false,
    });
  });

  it('recovers a forgotten password with the link of the email', async () => {
    const user = await app.server.signUp();
    const page = await app.open('/');
    await see(page, 'Password dimenticata?').click();
    await see(page, 'Recupera la password').waitFor();
    await type(page, 'Email', user.user.email);
    await press(page, 'Invia il link');
    await see(page, 'Se esiste un account con questa email').waitFor();
    await expect.poll(() => app.server.mailer.sent.length).toBe(1);
    const token = /#token=([\w-]+)/.exec(app.server.mailer.sent[0]?.text ?? '')?.[1] ?? '';
    expect(token).toBeTruthy();

    await page.goto(`${app.server.url}/reset-password#token=${token}`);
    await page.locator('#password').fill('una-nuova-password-lunga');
    expect(page.url()).not.toContain(token);
    expect(await page.locator('#open').getAttribute('href')).toBe(
      `jarvis://reset-password?token=${token}`,
    );
    await page.locator('#save').click();
    await see(page, 'Password cambiata').waitFor();

    await page.goto(app.server.url);
    await signIn(page, user.user.email, 'una-nuova-password-lunga');
    await see(page, /, signore/).waitFor();
  });

  it('explains what is wrong with the link of the email', async () => {
    const page = await app.open('/reset-password');
    await see(page, 'Il link non è completo').waitFor();
    expect(await page.locator('#form').isVisible()).toBe(false);
    await page.goto(`${app.server.url}/reset-password#token=gia-usato-o-inventato-0123456789`);
    await page.reload();
    await page.locator('#password').fill('una-nuova-password-lunga');
    await page.locator('#save').click();
    await page.getByText('Il link è scaduto o è già stato usato').waitFor();
    app.takeProblems();
  });

  it('explains it in the language of the browser', async () => {
    const { user } = await app.server.signUp({ locale: 'en' });
    await app.server.client().call(API.forgotPassword, { body: { email: user.email } });
    await expect.poll(() => app.server.mailer.sent.length).toBeGreaterThan(0);
    const { subject, text } = app.server.mailer.sent.at(-1)!;
    expect(subject).toBe('Reset your JARVIS password');
    const token = /#token=([\w-]+)/.exec(text)?.[1];
    const page = await app.open(`/reset-password#token=${token}`, undefined, { locale: 'en-US' });
    const save = async (password: string) => {
      await page.getByLabel('New password').fill(password);
      await page.getByRole('button', { name: 'Save' }).click();
    };
    await save('aaaaaaaaaa');
    await page.getByText('This password is too easy to guess').waitFor();
    await save('a-new-long-password');
    await page.getByText('Password changed').waitFor();
    await page.goto(`${app.server.url}/reset-password#token=${token}`);
    await page.reload();
    await save('another-long-password');
    await page.getByText('The link has expired or was already used').waitFor();
    app.takeProblems();
  });

  it('closes the session of a lost device', async () => {
    const user = await app.server.signUp();
    const lost = await app.open('/', user);
    await see(lost, /, signore/).waitFor();
    const here = app.server.asUser(
      await app.server.client().call(API.login, {
        body: {
          email: user.user.email,
          password: PASSWORD,
          device: { name: 'Telefono nuovo', platform: 'web' },
        },
      }),
    );
    const page = await app.open('/settings/security', here);
    await see(page, 'iPhone 17').waitFor();
    await press(page, 'Scollega tutti gli altri');
    await confirm(page, 'Scollega');
    await page.getByText('iPhone 17').waitFor({ state: 'detached' });
    await see(lost, 'La sessione è scaduta').waitFor();
    expect(await lost.evaluate(() => localStorage.getItem('jarvis-session'))).toBeNull();
    expect(await lost.getByText(/, signore/).count()).toBe(0);
    await see(page, 'Questo dispositivo').waitFor();
    app.takeProblems();
  });

  it('speaks another language', async () => {
    const user = await app.server.signUp();
    const page = await app.open('/profile', user);
    await see(page, 'English').click();
    await press(page, 'Salva');
    await page.getByRole('tab', { name: 'Activity' }).waitFor();
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('en');
  });

  it('gives back the data and then deletes everything', async () => {
    const user = await app.server.signUp();
    await user.api.call(API.createMemory, { body: { content: 'Abito a Torino' } });
    const page = await app.open('/settings/privacy', user);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      see(page, 'Scarica i tuoi dati').click(),
    ]);
    const chunks: Buffer[] = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).toString()).toContain('Abito a Torino');

    await see(page, 'Elimina l’account').click();
    await press(page, 'Continua');
    await type(page, 'Password', PASSWORD);
    await press(page, 'Elimina per sempre');
    await page.getByRole('button', { name: 'Accedi' }).waitFor();
    await signIn(page, user.user.email, PASSWORD);
    await see(page, 'Email o password non corretti').waitFor();
    app.takeProblems();
  });
});
