import { API } from '@jarvis/types';
import type { Page } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { App, checkPages, DESKTOP, PASSWORD, see } from './support';

let app: App;
beforeAll(async () => {
  app = await App.start();
});
checkPages(() => app);
afterAll(() => app.close());

/** Moves with the Tab key up to something, which must show that it is the current one. */
async function reach(page: Page, role: Parameters<Page['getByRole']>[0], name: string | RegExp) {
  const target = page.getByRole(role, { name, exact: true }).filter({ visible: true }).last();
  await target.waitFor();
  const isCurrent = () => target.evaluate((element) => element === document.activeElement);
  for (let presses = 0; !(await isCurrent()); presses++) {
    if (presses === 60) throw new Error(`The Tab key never reaches ${name}`);
    await page.keyboard.press('Tab');
  }
  const color = await target.evaluate((element) => {
    // The frame of a field lights up, everything else gets an outline.
    if (element.matches('input:not([type=checkbox]), textarea')) {
      return getComputedStyle(element.parentElement as Element).borderTopColor;
    }
    const { outlineStyle, outlineColor } = getComputedStyle(element);
    return outlineStyle === 'none' ? 'nothing' : outlineColor;
  });
  expect(color, `What shows that "${name}" is the current element`).toBe('rgb(73, 217, 248)');
}

it('works with the keyboard alone', { timeout: 60_000 }, async () => {
  const user = await app.server.signUp();
  const page = await app.open('/login', undefined, DESKTOP);
  await reach(page, 'textbox', 'Email');
  await page.keyboard.type(user.user.email);
  // The key that ends a field goes to the next one, and from the last one sends everything.
  await page.keyboard.press('Enter');
  await page.keyboard.type(PASSWORD);
  await page.keyboard.press('Enter');

  await reach(page, 'tab', 'Attività');
  await page.keyboard.press('Space');
  await reach(page, 'tab', 'Cose da fare');
  await page.keyboard.press('Space');
  await reach(page, 'button', 'Nuova cosa da fare');
  await page.keyboard.press('Enter');
  await reach(page, 'textbox', 'Cosa c’è da fare');
  await page.keyboard.type('Comprare il pane');
  await reach(page, 'button', 'Aggiungi');
  await page.keyboard.press('Space');
  await reach(page, 'checkbox', 'Comprare il pane');
  await page.keyboard.press('Space');
  const completed = async () => {
    const { items } = await user.api.call(API.listTodos, { query: { status: 'done' } });
    return items.map((todo) => todo.title);
  };
  await expect.poll(completed).toEqual(['Comprare il pane']);
});

it('keeps the keyboard inside the windows that ask something', async () => {
  const user = await app.server.signUp();
  const page = await app.open('/more', user, DESKTOP);
  await reach(page, 'button', 'Esci');
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Esci' });
  await dialog.waitFor();
  const isInside = () => dialog.evaluate((element) => element.contains(document.activeElement));
  // The window takes the keyboard as soon as it has finished to appear.
  await expect.poll(isInside).toBe(true);
  for (let presses = 0; presses < 5; presses++) {
    await page.keyboard.press('Tab');
    expect(await isInside()).toBe(true);
  }
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await page.keyboard.press('Enter');
  await dialog.waitFor();
  // A touch outside closes it too.
  await page.mouse.click(5, 5);
  await dialog.waitFor({ state: 'detached' });
  // Whoever closes it is back where they were.
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.textContent))
    .toContain('Esci');
  await see(page, 'Esci').waitFor();
});

it('does not reach the page of another tab', async () => {
  const user = await app.server.signUp();
  await user.api.call(API.createTodo, { body: { title: 'Comprare il pane' } });
  const page = await app.open('/activity?view=todos', user);
  const box = page.getByRole('checkbox', { name: 'Comprare il pane' });
  await box.waitFor();
  await page.getByRole('tab', { name: 'Home' }).click();
  await page.getByRole('link', { name: 'Apri: Cose da fare' }).waitFor();
  expect(await box.count()).toBe(1);
});
