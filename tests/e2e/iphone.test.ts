import type { Page } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { App, checkPages, see } from './support';

let app: App;
beforeAll(async () => {
  app = await App.start();
});
checkPages(() => app);
afterAll(() => app.close());

/** The keyboard of an iPhone: the page stays as tall as before, and only a part of it can be seen. */
interface Area {
  height: number;
  offsetTop: number;
  scale: number;
}
const setVisible = (page: Page, area: Area) =>
  page.evaluate((next) => {
    Object.assign(window.visualViewport ?? {}, next);
    window.visualViewport?.dispatchEvent(new Event('resize'));
  }, area);

async function edges(page: Page, label: string) {
  const box = await page.getByLabel(label, { exact: true }).last().boundingBox();
  return { top: Math.round(box?.y ?? 0), bottom: Math.round((box?.y ?? 0) + (box?.height ?? 0)) };
}

it('keeps what is being written above the keyboard of an iPhone', async () => {
  const user = await app.server.signUp();
  const page = await app.open('/login', user);
  await page.addInitScript(() => {
    const everything = { height: innerHeight, width: innerWidth, offsetTop: 0, scale: 1 };
    const value = Object.assign(new EventTarget(), everything);
    Object.defineProperty(window, 'visualViewport', { value });
  });
  await page.goto(`${app.server.url}/chat/new`);
  const composer = 'Scrivi a JARVIS';
  await see(page, 'Come posso aiutarla, signore?').waitFor();
  const closed = await edges(page, composer);
  expect(closed.bottom).toBeGreaterThan(780);

  // Safari has also moved the page up, to show the box that would be covered.
  await setVisible(page, { height: 460, offsetTop: 200, scale: 1 });
  const open = await edges(page, composer);
  expect(open.bottom).toBeLessThanOrEqual(660);
  expect(open.bottom).toBeGreaterThan(600);
  const back = await page.getByRole('button', { name: 'Indietro' }).last().boundingBox();
  expect(back?.y).toBeGreaterThanOrEqual(200);

  // The windows that ask something stay in the visible part too.
  await see(page, 'Personal').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Con chi vuoi parlare?').waitFor();
  expect((await dialog.boundingBox())?.height).toBe(460);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });

  await setVisible(page, { height: 844, offsetTop: 0, scale: 1 });
  expect(await edges(page, composer)).toEqual(closed);
  // Who enlarges the page to read better sees less of it, but there is no keyboard.
  await setVisible(page, { height: 422, offsetTop: 100, scale: 2 });
  expect(await edges(page, composer)).toEqual(closed);
});

it('does not enlarge the page when a field is touched', async () => {
  const user = await app.server.signUp();
  for (const path of ['/chat/new', '/chats', '/memory', '/documents', '/profile']) {
    const page = await app.open(path, user);
    const fields = page.locator('input:not([type=checkbox]):not([type=file]), textarea');
    await fields.first().waitFor();
    const sizes = await fields.evaluateAll((all) =>
      all.map((field) => parseFloat(getComputedStyle(field).fontSize)),
    );
    // Below this size Safari enlarges it on an iPhone.
    expect(Math.min(...sizes), path).toBeGreaterThanOrEqual(16);
  }
});
