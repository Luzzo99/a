/** Looks for what moves the caret of a password that is shown: seen once on GitHub, never elsewhere. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { App, checkPages } from './support';

let app: App;
beforeAll(async () => {
  app = await App.start();
});
afterAll(() => app.close());
checkPages(() => app);

it('goes on with a password after a look at it, many times', { timeout: 200_000 }, async () => {
  const wrong: string[] = [];
  for (let round = 0; round < 50; round++) {
    const page = await app.open('/login');
    const field = page.getByLabel('Password', { exact: true });
    await field.waitFor();
    await page.evaluate(() => {
      const box = document.querySelector<HTMLInputElement>('input[type=password]');
      if (!box) throw new Error('No password');
      const log: string[] = [];
      Object.assign(window, { log });
      const write = (what: string) =>
        log.push(
          `${performance.now().toFixed(0)} ${what} ${box.type} ${String(box.selectionStart)} ${box.value} ${document.activeElement === box ? 'here' : String(document.activeElement?.tagName)}`,
        );
      for (const name of ['touchstart', 'touchend', 'mousedown', 'mouseup', 'click', 'keydown'])
        document.addEventListener(name, (event) => {
          const { key = '' } = event as KeyboardEvent;
          write(`${name} ${key} ${String(event.defaultPrevented)}`);
        });
      for (const name of ['focus', 'blur', 'input', 'select', 'selectionchange'])
        box.addEventListener(name, () => write(name));
      document.addEventListener('selectionchange', () => write('document selectionchange'));
      new MutationObserver((changes) => {
        write(`changed ${changes.map((change) => String(change.attributeName)).join()}`);
      }).observe(box, { attributes: true });
      new MutationObserver((changes) => {
        write(`page changed ${String(changes.length)}`);
      }).observe(document.body, { childList: true, subtree: true });
    });
    await field.tap();
    await page.keyboard.type('cavallo');
    await page.getByRole('button', { name: 'Mostra la password' }).tap();
    await page.keyboard.type('-batteria');
    await page.getByRole('button', { name: 'Nascondi la password' }).tap();
    await page.keyboard.type('-42');
    const value = await field.inputValue();
    if (value !== 'cavallo-batteria-42' || round === 0) {
      const log = await page.evaluate(() => (window as unknown as { log: string[] }).log);
      process.stdout.write(`\nround ${String(round)} ${value}\n${log.join('\n')}\n`);
    }
    if (value !== 'cavallo-batteria-42') wrong.push(value);
    await app.leave();
  }
  process.stdout.write(`\nwrong ${String(wrong.length)}\n`);
  expect(wrong).toEqual([]);
});
