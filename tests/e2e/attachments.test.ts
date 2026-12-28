import type { Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { imageInfo } from '../../apps/backend/src/core/image-info';
import { png } from '../../apps/backend/tests/support/files';
import { photoOfPhone } from '../support/photo';
import { App, checkPages, DESKTOP, press, SAFARI, see, write, type TestUser } from './support';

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

interface Chosen {
  name: string;
  mimeType: string;
  buffer: Buffer;
}
async function attach(page: Page, ...files: Chosen[]): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await press(page, 'Allega foto o file');
  await (await chooser).setFiles(files);
}
const contract: Chosen = {
  name: 'Contratto.txt',
  mimeType: 'text/plain',
  buffer: Buffer.from('Il canone è di 700 euro al mese.'),
};
/** Next to the words, once it has arrived. */
const ready = (page: Page, name: string) => page.getByRole('img', { name, exact: true });

/** What the model has received with the last question. */
function asked() {
  const { messages } = app.server.model.agentRequests.at(-1)!;
  const content = messages.findLast(({ role }) => role === 'user')?.content;
  if (!Array.isArray(content)) return content;
  return content.map((part) => {
    if (part.type === 'text') return part.text;
    const data = Buffer.from(part.url.slice(part.url.indexOf(',') + 1), 'base64');
    return { ...imageInfo(data), exif: data.includes('Exif') };
  });
}

describe('a message with photos and files', () => {
  it('takes them to the model, and shows them as large as the screen', async () => {
    const page = await app.open('/', user);
    const photo = await photoOfPhone(page);
    await attach(page, { name: 'IMG_0042.JPG', mimeType: 'image/jpeg', buffer: photo }, contract);
    await ready(page, 'IMG_0042.JPG').waitFor();
    await ready(page, 'Contratto.txt').waitFor();
    app.server.model.reply('Una bandiera, e un affitto da 700 euro.');
    await write(page, 'Che cosa sono?');
    await see(page, 'Una bandiera, e un affitto da 700 euro.').waitFor();
    expect(asked()).toEqual([
      'Foto allegata: «IMG_0042.jpg»',
      // Straight, smaller, and without what the phone wrote inside.
      { mimeType: 'image/jpeg', width: 1500, height: 2000, exif: false },
      expect.stringContaining('700 euro al mese'),
      'Che cosa sono?',
    ]);

    // It is still there later, when it has to be asked for again.
    await page.reload();
    const thumbnail = page.getByRole('button', { name: 'Apri IMG_0042.jpg' });
    await thumbnail.locator('img').waitFor({ state: 'attached' });
    const { width, height } = (await thumbnail.boundingBox())!;
    expect(width / height).toBeCloseTo(0.75, 1);
    await thumbnail.click();
    const viewer = page.getByRole('dialog', { name: 'IMG_0042.jpg' });
    const large = viewer.getByRole('img', { name: 'IMG_0042.jpg' }).first();
    const size = async () => (await large.boundingBox())!;
    await expect.poll(async () => (await size()).width).toBe(390);
    await large.dblclick();
    await expect.poll(async () => (await size()).width).toBeCloseTo(390 * 2.5, 0);
    await large.dblclick();
    await expect.poll(async () => (await size()).width).toBe(390);
    // Dragged away.
    await page.mouse.move(200, 300);
    await page.mouse.down();
    await page.mouse.move(200, 500, { steps: 8 });
    await page.mouse.up();
    await viewer.waitFor({ state: 'detached' });

    await page.getByRole('link', { name: 'Apri Contratto.txt' }).click();
    await see(page, 'Riassumi con JARVIS').waitFor();
  });

  it('says what has not arrived, which can be sent again or taken away', async () => {
    const page = await app.open('/', user);
    const picture: Chosen = { name: 'gatto.png', mimeType: 'image/png', buffer: png(40, 30) };
    await page.route('**/v1/images?*', (route) => route.abort());
    await attach(page, picture, {
      name: 'rotta.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from('Non è una foto'),
    });
    await see(page, 'Questa foto non si può aprire: provane un’altra').waitFor();
    await page.getByPlaceholder('Chiedi a JARVIS').fill('Chi è?');
    const send = page.getByRole('button', { name: 'Invia', exact: true });
    expect(await send.isEnabled()).toBe(false);
    await page.unrouteAll();
    await press(page, 'gatto.png, non inviato: riprova');
    await ready(page, 'gatto.png').waitFor();
    await press(page, 'Togli rotta.jpg');
    app.server.model.reply('Un gatto.');
    await send.click();
    await see(page, 'Un gatto.').waitFor();
    expect(asked()).toEqual([
      'Foto allegata: «gatto.jpg»',
      { mimeType: 'image/jpeg', width: 40, height: 30, exif: false },
      'Chi è?',
    ]);
    // The browser says it of the request that the test has stopped.
    for (const problem of app.takeProblems()) expect(problem).toMatch(/ERR_FAILED|access control/);
  });

  // The other browsers do not let a test write in the clipboard.
  it.skipIf(SAFARI)('takes a picture of the screen from the clipboard', async () => {
    const page = await app.open('/', user, {
      ...DESKTOP,
      isMobile: false,
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    const box = page.getByPlaceholder('Chiedi a JARVIS');
    await box.click();
    const copy = (words?: string) =>
      page.evaluate(async (text) => {
        const canvas = document.createElement('canvas');
        const picture = await new Promise<Blob>((resolve) =>
          canvas.toBlob((blob) => resolve(blob!)),
        );
        const items: Record<string, Blob> = { 'image/png': picture };
        if (text) items['text/plain'] = new Blob([text], { type: 'text/plain' });
        await navigator.clipboard.write([new ClipboardItem(items)]);
      }, words);
    await copy();
    await page.keyboard.press('Control+V');
    await ready(page, 'image.png').waitFor();
    // A table is copied with its picture: the words are enough.
    await copy('Totale 84 euro');
    await page.keyboard.press('Control+V');
    await expect.poll(() => box.inputValue()).toBe('Totale 84 euro');
    expect(await page.getByRole('button', { name: /^Togli/ }).count()).toBe(1);
    app.server.model.reply('Vedo.');
    await page.keyboard.press('Enter');
    await see(page, 'Vedo.').waitFor();
    expect(asked()).toHaveLength(3);
  });
});
