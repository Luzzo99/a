import { API } from '@jarvis/types';
import type { Locator, Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, callTool, checkPages, inView, press, see, type TestUser, write } from './support';

let app: App;
let user: TestUser;
beforeAll(async () => {
  app = await App.start();
});
beforeEach(async () => {
  user = await app.server.signUp();
  // The engine of Safari has a voice of its own, which would read these long answers to the end.
  await app.server.readAloud(user, false);
});
checkPages(() => app);
afterAll(() => app.close());

const SENTENCE = 'Una frase abbastanza lunga da occupare un paio di righe sul telefono.';
const paragraphs = (from: number, to: number, name = 'Punto') =>
  Array.from({ length: to - from }, (_, i) => `${name} ${from + i + 1}. ${SENTENCE}\n\n`).join('');

/** In the conversation, and not in the words for who listens to the screen. */
const said = (page: Page, text: string) => page.getByText(text).and(page.locator('[dir]'));
const topOf = async (place: Locator) => (await place.boundingBox())?.y ?? Number.NaN;
const steady = async (place: Locator) => {
  let before = Number.NaN;
  await expect
    .poll(async () => {
      const now = await topOf(place);
      const still = now === before;
      before = now;
      return still;
    })
    .toBe(true);
  return before;
};
/** Scrolls the list as a wheel does: Playwright has none for the phones of WebKit. */
const scroll = (inside: Locator, by: number) =>
  inside.evaluate((node, distance) => {
    let list = node.parentElement;
    while (list && !/auto|scroll/.test(getComputedStyle(list).overflowY)) list = list.parentElement;
    list?.dispatchEvent(new WheelEvent('wheel', { deltaY: distance, bubbles: true }));
    list?.scrollBy(0, distance);
  }, by);

describe('the end of a conversation', () => {
  it('shows by itself what is waiting for an answer', async () => {
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'manual' } });
    app.server.model.reply(callTool('todo_create', { title: 'Chiamare Anna' }), 'Aggiunto.');
    const page = await app.open('/', user);
    await write(page, 'Segna di chiamare Anna');
    const approve = page.getByRole('button', { name: 'Approva' });
    await approve.waitFor();
    await expect.poll(() => inView(approve)).toBe(true);
    await page.reload();
    await approve.waitFor();
    await expect.poll(() => inView(approve)).toBe(true);
    await press(page, 'Approva');
    await see(page, 'Aggiunto.').waitFor();

    app.server.model.reply(paragraphs(0, 12));
    await write(page, 'Parlami di Anna');
    await expect.poll(() => inView(said(page, 'Punto 12.'))).toBe(true);
    const call = callTool('todo_create', { title: 'Chiamare Marta' });
    app.server.model.reply({ ...call, text: 'Ci penso io.' });
    await write(page, 'E anche Marta');
    await approve.waitFor();
    await expect.poll(() => inView(approve)).toBe(true);
    // Writing something else is an answer too, and leaves what had been said.
    app.server.model.reply('Allora lascio stare.');
    await write(page, 'Anzi no');
    await said(page, 'Allora lascio stare.').waitFor();
    await approve.waitFor({ state: 'detached' });
    await said(page, 'Ci penso io.').waitFor();
  });

  it('follows an answer while it is written, and leaves alone who goes back to read', async () => {
    const page = await app.open('/', user);
    for (const turn of ['prima', 'seconda']) {
      const held = app.server.model.hold(paragraphs(0, 16, turn), `Fine della ${turn}`);
      await write(page, 'Raccontami tutto');
      await expect.poll(() => inView(said(page, `${turn} 16.`))).toBe(true);
      held.write(paragraphs(16, 20, turn));
      await expect.poll(() => inView(said(page, `${turn} 20.`))).toBe(true);

      const reading = said(page, `${turn} 7.`);
      await scroll(reading, -600);
      const place = await steady(reading);
      expect(await inView(reading)).toBe(true);
      for (let from = 20; from < 26; from += 2) {
        held.write(paragraphs(from, from + 2, turn));
        await said(page, `${turn} ${from + 2}.`).waitFor();
        expect(await topOf(reading)).toBe(place);
      }
      held.release();
      await page
        .getByRole('button', { name: 'Interrompi la risposta' })
        .waitFor({ state: 'detached' });
      expect(await steady(reading)).toBeCloseTo(place, 0);

      await press(page, 'Vai alla fine');
      await expect.poll(() => inView(said(page, `Fine della ${turn}`))).toBe(true);
      await page.getByRole('button', { name: 'Vai alla fine' }).waitFor({ state: 'detached' });
    }
  });
});
