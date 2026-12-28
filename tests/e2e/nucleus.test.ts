import type { Page } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { App, checkPages, press } from './support';

let app: App;
beforeAll(async () => {
  app = await App.start();
});
checkPages(() => app);
afterAll(() => app.close());

/** How many times a nucleus is drawn in half a second. */
const drawings = (page: Page) =>
  page.evaluate(async () => {
    const { prototype } = WebGLRenderingContext;
    const draw = Reflect.get(prototype, 'drawArrays');
    let times = 0;
    prototype.drawArrays = function (...options) {
      times++;
      draw.apply(this, options);
    };
    await new Promise((resolve) => setTimeout(resolve, 500));
    prototype.drawArrays = draw;
    return times;
  });

/** How bright the heart of the nucleus of the Home is at its brightest, up to 255. */
async function brightness(page: Page): Promise<number> {
  const { x, y, width, height } = await page
    .locator('canvas')
    .first()
    .evaluate((canvas) => canvas.getBoundingClientRect().toJSON() as DOMRect);
  // On its corners there are the instruments, with their own text.
  const picture = await page.screenshot({
    clip: { x: x + width / 3, y: y + height / 3, width: width / 3, height: height / 3 },
  });
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const copy = document.createElement('canvas');
    [copy.width, copy.height] = [image.width, image.height];
    const context = copy.getContext('2d') as CanvasRenderingContext2D;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, copy.width, copy.height).data;
    return pixels.reduce((most, value, at) => (at % 4 === 3 ? most : Math.max(most, value)), 0);
  }, picture.toString('base64'));
}

const openHome = async (reducedMotion: 'reduce' | 'no-preference') => {
  const page = await app.open('/', await app.server.signUp(), { reducedMotion });
  await page.getByRole('link', { name: 'Apri: Cose da fare' }).waitFor();
  return page;
};

it('draws the nucleus only while it is seen', async () => {
  const page = await openHome('no-preference');
  expect(await drawings(page)).toBeGreaterThan(0);
  await press(page, 'Notifiche');
  await expect.poll(() => drawings(page)).toBe(0);
  await press(page, 'Indietro');
  await expect.poll(() => drawings(page)).toBeGreaterThan(0);
});

it('keeps the nucleus still for who asked for less motion', async () => {
  const page = await openHome('reduce');
  await expect.poll(() => drawings(page)).toBe(0);
  expect(await brightness(page)).toBeGreaterThan(150);
  await press(page, 'Notifiche');
  await press(page, 'Indietro');
  await expect.poll(() => drawings(page)).toBe(0);
  expect(await brightness(page)).toBeGreaterThan(150);
});

it('draws the nucleus again when the system had taken its drawing away', async () => {
  const page = await openHome('reduce');
  await expect.poll(() => drawings(page)).toBe(0);
  const system = await page
    .locator('canvas')
    .first()
    .evaluateHandle((canvas: HTMLCanvasElement) => {
      const found = canvas.getContext('webgl')?.getExtension('WEBGL_lose_context');
      if (!found) throw new Error('This browser cannot take a drawing away');
      return found;
    });
  await system.evaluate((extension) => extension.loseContext());
  await expect.poll(() => brightness(page)).toBeLessThan(150);
  await system.evaluate((extension) => extension.restoreContext());
  await expect.poll(() => brightness(page)).toBeGreaterThan(150);
});
