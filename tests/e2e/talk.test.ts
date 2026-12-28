import { API } from '@jarvis/types';
import type { Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  App,
  callTool,
  checkPages,
  confirm,
  DESKTOP,
  inView,
  press,
  see,
  textIn,
  type TestUser,
} from './support';

/** The conversation where the browser speaks, and the keyboard is what listens. */

let app: App;
let user: TestUser;
beforeAll(async () => {
  app = await App.start({ env: { MAX_ACCOUNTS: '20' } });
});
beforeEach(async () => {
  user = await app.server.signUp({ displayName: 'Anna' });
});
checkPages(() => app);
afterAll(() => app.close());

const field = (page: Page) => page.getByRole('textbox', { name: 'Parla o scrivi a JARVIS' });
/** What the browser has said so far. */
const spoken = (page: Page) =>
  page.evaluate(() => window.spoken.map(({ text, heard }) => ({ text, heard })));
const GREETING = /^(Buongiorno|Buon pomeriggio|Buonasera), signore\. Mi dica\.$/;
const texts = async (page: Page) =>
  (await spoken(page)).map(({ text }) => text).filter((text) => !GREETING.test(text));
const lastMessages = async () => {
  const [conversation] = (await user.api.call(API.listConversations, { query: {} })).items;
  const params = { id: conversation?.id ?? '' };
  return (await user.api.call(API.listMessages, { params, query: {} })).items;
};
const isFocused = (page: Page) =>
  field(page).evaluate((node) => node === node.ownerDocument.activeElement);

describe('talking with JARVIS', () => {
  it('goes a turn after the other, with the keyboard always open', async () => {
    const { model } = app.server;
    const page = await app.open('/', user, { voice: 30 });
    await press(page, 'Parla con JARVIS');
    // He speaks first, as somebody who has been called.
    await expect.poll(async () => (await spoken(page))[0]?.heard).toMatch(GREETING);
    expect(await page.evaluate(() => window.spoken[0]?.voice)).toBe('Luca (migliorata)');
    await see(page, 'Mi dica').waitFor();
    await see(page, /poi il microfono della tastiera/).waitFor();
    await field(page).tap();
    await field(page).fill('Che tempo fa domani');
    await see(page, 'La ascolto').waitFor();
    const writing = model.hold(
      'Domani a Torino piove. Porta',
      ' l’ombrello.\n\n- Mattina: 7 gradi',
    );
    await page.keyboard.press('Enter');
    await writing.started;
    // The first sentence is heard while the rest is still being written.
    await expect.poll(() => texts(page)).toEqual(['Domani a Torino piove.']);
    await see(page, 'Che tempo fa domani').waitFor();
    expect(await isFocused(page)).toBe(true);
    writing.release();
    await expect
      .poll(() => texts(page))
      .toEqual(['Domani a Torino piove.', 'Porta l’ombrello.', 'Mattina: 7 gradi']);
    await see(page, 'Mattina: 7 gradi').waitFor();
    await see(page, 'Mi dica').waitFor();
    expect(textIn(model.agentRequests[0])).toBe('Che tempo fa domani');

    // Who dictates can close the sentence with the name.
    model.reply('Dodici gradi.');
    await field(page).fill('E dopodomani a Roma Jarvis');
    await expect.poll(async () => (await texts(page)).at(-1)).toBe('Dodici gradi.');
    await expect.poll(async () => (await lastMessages()).length).toBe(4);
    expect(
      (await lastMessages()).map(({ role, content, source }) => [role, content, source]),
    ).toEqual([
      ['assistant', 'Dodici gradi.', 'text'],
      ['user', 'E dopodomani a Roma', 'voice'],
      ['assistant', 'Domani a Torino piove. Porta l’ombrello.\n\n- Mattina: 7 gradi', 'text'],
      ['user', 'Che tempo fa domani', 'voice'],
    ]);

    await press(page, 'Altre azioni');
    await confirm(page, 'Apri la trascrizione');
    await page.waitForURL(/\/chat\//);
    await see(page, 'Dodici gradi.').waitFor();
  });

  it('is silent as soon as somebody talks over it, and knows where it was', async () => {
    const { model } = app.server;
    const page = await app.open('/voice', user, { voice: 150 });
    const answer =
      'La carbonara vuole guanciale, uova e pecorino. Si comincia dal guanciale, che va in padella senza olio.';
    model.reply(answer);
    await field(page).fill('Come si fa la carbonara');
    await press(page, 'Invia');
    await see(page, 'Un tocco e mi fermo').waitFor();
    await expect.poll(async () => (await spoken(page))[0]?.heard).toContain('guanciale,');
    // The microphone hears the voice of JARVIS too.
    await field(page).pressSequentially('c');
    await field(page).fill('carbonara vuole guanciale aspetta quante uova');
    await see(page, 'La ascolto').waitFor();
    const { heard } = (await spoken(page)).at(-1) ?? { heard: '' };
    expect(heard.length).toBeLessThan(answer.length / 2);
    model.reply('Due a testa.');
    await press(page, 'Invia');
    await expect.poll(async () => (await texts(page)).at(-1)).toBe('Due a testa.');
    const asked = model.agentRequests.at(-1);
    expect(textIn(asked)).toContain('quante uova');
    // It is told how far it was heard.
    expect(JSON.stringify(asked?.messages)).toContain('carbonara vuole guanciale');

    // With a touch on the nucleus everything stops.
    const writing = model.hold('C’era una volta un re. E', ' poi una regina.');
    await field(page).fill('Raccontami una storia');
    await press(page, 'Invia');
    await writing.started;
    await expect.poll(async () => (await texts(page)).at(-1)).toBe('C’era una volta un re.');
    await press(page, 'Interrompi JARVIS');
    writing.release();
    await see(page, 'Mi dica').waitFor();
    expect((await texts(page)).at(-1)).toBe('C’era una volta un re.');
  });

  it('waits for a touch when the browser wants one, and can stay silent', async () => {
    const { model } = app.server;
    const page = await app.open('/voice', user, { voice: -1 });
    // Nothing has been pressed yet: the greeting is only written.
    await see(page, /^Buon.*, signore$/).waitFor();
    model.reply('Sono le nove.');
    await field(page).fill('Che ore sono');
    await press(page, 'Invia');
    await page.getByRole('button', { name: 'Ascolta la risposta' }).waitFor();
    await see(page, 'Sono le nove.').waitFor();
    expect(await spoken(page)).toEqual([]);

    await press(page, 'Rispondi solo per iscritto');
    model.reply('Le dieci.');
    await field(page).fill('E adesso');
    await press(page, 'Invia');
    await see(page, 'Le dieci.').waitFor();
    expect(await page.getByRole('button', { name: 'Ascolta la risposta' }).count()).toBe(0);
  });

  it('makes room for what it asks, also on the smallest iPhone', async () => {
    const { model } = app.server;
    const content = 'Il vecchio indirizzo di casa';
    const { id } = await user.api.call(API.createMemory, { body: { content } });
    const [width, height] = [375, 667];
    const page = await app.open('/voice', user, { viewport: { width, height }, voice: 0 });
    await field(page).tap();
    // The keyboard.
    await page.setViewportSize({ width, height: height - 291 });
    model.reply(callTool('memory_delete', { id, content }), 'Fatto, l’ho dimenticato.');
    await field(page).fill('Dimentica il vecchio indirizzo');
    await press(page, 'Invia');
    const approve = page.getByRole('button', { name: 'Approva' });
    await approve.waitFor();
    await see(page, 'In attesa della sua decisione').waitFor();
    await expect.poll(() => texts(page)).toEqual(['Mi serve una sua conferma, signore.']);
    await expect.poll(() => inView(approve)).toBe(true);
    expect(await inView(field(page))).toBe(true);
    // The keyboard goes away by itself, and what is about to be done can be read.
    await expect.poll(() => isFocused(page)).toBe(false);
    await page.setViewportSize({ width, height });
    const asked = page.getByText(`Eliminare per sempre il ricordo: ${content}`).last();
    await expect.poll(() => inView(asked)).toBe(true);
    expect(await inView(approve)).toBe(true);
    await approve.click();
    await expect.poll(async () => (await texts(page)).at(-1)).toBe('Fatto, l’ho dimenticato.');
    expect((await user.api.call(API.listMemories, { query: {} })).items).toEqual([]);
  });

  it('listens after one touch, and again after every answer', async () => {
    const { model } = app.server;
    const page = await app.open('/voice', user, { voice: 30, ears: 'open' });
    const hear = async (words: string, settled = false) => {
      await expect.poll(() => page.evaluate(() => window.listens())).toBe(true);
      expect(
        await page.evaluate(([words, settled]) => window.hear(words, settled), [
          words,
          settled,
        ] as const),
      ).toBe(true);
    };
    await see(page, 'Tocchi e parli').waitFor();
    await see(page, /^Tocchi il nucleo e parli/).waitFor();
    expect(await page.evaluate(() => window.listens())).toBe(false);
    await press(page, 'Parla con JARVIS');
    await see(page, 'La ascolto').waitFor();
    model.reply('Domani a Torino piove. Porti l’ombrello.');
    await hear('che tempo');
    await see(page, 'che tempo').waitFor();
    await hear('che tempo fa domani');
    await expect.poll(() => texts(page)).toEqual(['Domani a Torino piove. Porti l’ombrello.']);
    await see(page, 'Domani a Torino piove. Porti l’ombrello.').waitFor();

    // Nobody has touched anything meanwhile, and what is not finished is waited for.
    model.reply('Fatto, signore.');
    await hear('ricordami domani alle', true);
    await see(page, 'ricordami domani alle').waitFor();
    await hear('ricordami domani alle nove di chiamare Anna', true);
    await expect.poll(async () => (await texts(page)).at(-1)).toBe('Fatto, signore.');
    expect(textIn(model.agentRequests.at(-1))).toBe('ricordami domani alle nove di chiamare Anna');
    expect((await lastMessages()).map(({ role, source }) => [role, source])).toEqual([
      ['assistant', 'text'],
      ['user', 'voice'],
      ['assistant', 'text'],
      ['user', 'voice'],
    ]);

    await hear('basta così, grazie');
    await see(page, 'Tocchi e parli').waitFor();
    expect(await page.evaluate(() => window.listens())).toBe(false);
    expect(await lastMessages()).toHaveLength(4);

    // The next time it is not asked for: he says hello and listens, if the browser lets him speak first.
    await page.getByRole('button', { name: 'Accendi il microfono' }).tap();
    await see(page, 'La ascolto').waitFor();
    await press(page, 'Chiudi');
    await see(page, /^Buon.*, signore$/).waitFor();
    expect(await page.evaluate(() => window.listens())).toBe(false);
    await press(page, 'Parla con JARVIS');
    await see(page, 'La ascolto').waitFor();
  });

  it('on a computer also hears who talks over him, and says why it cannot hear', async () => {
    const { model } = app.server;
    const computer = { ...DESKTOP, isMobile: false, hasTouch: false };
    const page = await app.open('/voice', user, { ...computer, voice: 150, ears: 'open' });
    const hear = (words: string) => page.evaluate((words) => window.hear(words), words);
    await see(page, 'Per interrompermi basta parlare.').waitFor();
    await press(page, 'Parla con JARVIS');
    await see(page, 'La ascolto').waitFor();
    model.reply('La carbonara vuole guanciale, uova e pecorino. Si comincia dal guanciale.');
    await hear('come si fa la carbonara');
    await see(page, 'Un tocco e mi fermo').waitFor();
    await expect.poll(async () => (await spoken(page))[0]?.heard).toContain('guanciale,');
    // The microphone hears the voice of JARVIS too.
    expect(await hear('la carbonara vuole guanciale')).toBe(true);
    await see(page, 'Un tocco e mi fermo').waitFor();
    model.reply('Due a testa.');
    expect(await hear('la carbonara vuole guanciale quante uova')).toBe(true);
    await see(page, 'quante uova').waitFor();
    await expect.poll(async () => (await texts(page)).at(-1)).toBe('Due a testa.');
    expect(textIn(model.agentRequests.at(-1))).toContain('quante uova');

    const deaf = await app.open('/voice', user, { voice: 30, ears: 'refused' });
    await press(deaf, 'Parla con JARVIS');
    await see(deaf, /^Il browser non mi lascia usare il microfono/).waitFor();
    await see(deaf, /poi il microfono della tastiera/).waitFor();
  });

  it('is dictated in the chats too, with the words that come while they are said', async () => {
    const { model } = app.server;
    const page = await app.open('/', user, { ears: 'open' });
    const hear = (words: string) => page.evaluate((words) => window.hear(words), words);
    const composer = page.getByRole('textbox', { name: 'Chiedi a JARVIS' });
    await press(page, 'Detta un messaggio');
    await expect.poll(() => page.evaluate(() => window.listens())).toBe(true);
    await hear('ricordami');
    await expect.poll(() => composer.inputValue()).toBe('ricordami');
    await hear('ricordami il pane');
    await expect.poll(() => composer.inputValue()).toBe('ricordami il pane');
    // The field is as tall as its text, up to a point.
    const heights = () => composer.evaluate((field) => [field.clientHeight, field.scrollHeight]);
    expect(await heights()).toEqual([52, 52]);
    await hear('ricordami il pane e di chiamare il medico domani mattina presto');
    await expect.poll(async () => (await heights())[0]).toBeGreaterThan(52);
    const [shown, whole] = await heights();
    expect(shown).toBe(whole);
    await composer.fill('ricordami il pane');
    expect(await heights()).toEqual([52, 52]);
    model.reply('Fatto.');
    await press(page, 'Invia');
    await see(page, 'Fatto.').waitFor();
    expect(await page.evaluate(() => window.listens())).toBe(false);
    expect(textIn(model.agentRequests.at(-1))).toBe('ricordami il pane');
  });

  it('is written with the keyboard on a computer', async () => {
    const page = await app.open('/voice', user, {
      ...DESKTOP,
      isMobile: false,
      hasTouch: false,
      voice: 0,
    });
    await see(page, 'Mi dica').waitFor();
    expect(await isFocused(page)).toBe(true);
    app.server.model.reply('Buongiorno a lei.');
    await page.keyboard.type('Buon');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('giorno');
    await page.keyboard.press('Enter');
    await see(page, 'Buongiorno a lei.').waitFor();
    expect(textIn(app.server.model.agentRequests[0])).toBe('Buon\ngiorno');
    expect(await isFocused(page)).toBe(true);
  });
});
