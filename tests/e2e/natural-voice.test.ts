import { API } from '@jarvis/types';
import { silence } from '@jarvis/voice-engine/testing';
import type { Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { FakeVoiceHome, humSeconds } from '../../apps/backend/tests/support/voice';
import { App, checkPages, confirm, pick, press, see, write, type TestUser } from './support';

/** The voice of who has JARVIS on a computer of their own: the server downloads it and speaks. */

const home = new FakeVoiceHome(false, {
  size: 148_000_000,
  soundOf: (text) => silence(humSeconds(text)),
});
let app: App;
let user: TestUser;
beforeAll(async () => {
  app = await App.start({ overrides: { voiceHome: home } });
});
beforeEach(async () => {
  user = await app.server.signUp();
});
checkPages(() => app);
afterAll(() => app.close());

const hears = (page: Page, text: string) =>
  expect
    .poll(() => page.evaluate(() => window.played.at(-1) ?? 0))
    .toBeCloseTo(humSeconds(text), 1);

it('is downloaded by the server while the page is somewhere else, and is one for every device', async () => {
  const page = await app.open('/', user, { recordings: true });
  const computer = await app.open('/settings/voice', user, { recordings: true });
  await computer.getByRole('button', { name: 'Scarica (148 MB)' }).waitFor();

  await press(page, 'Scegli');
  await press(page, 'Scarica (148 MB)');
  await see(page, 'Scarico le voci: 0 di 148 MB').waitFor();
  await see(computer, 'Scarico le voci: 0 di 148 MB').waitFor();
  home.arrive(home.size / 2);
  await expect.poll(() => page.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('50');
  await press(page, 'Indietro');
  home.arrive(home.size);
  await hears(page, 'Ecco la mia nuova voce, signore.');

  // Nobody had asked for it there: it is ready, and says nothing.
  await pick(computer, /^Voce 4/);
  await expect.poll(async () => (await user.api.call(API.getSettings)).voice.voice).toBe('m4');
  expect(await computer.evaluate(() => window.played)).toEqual([]);
  await computer.goto(app.server.url);
  app.server.model.reply('Ha tre impegni, signore.');
  await write(computer, 'Che cosa ho oggi?');
  await hears(computer, 'Ha tre impegni, signore.');
  expect(home.asked.at(-1)).toMatchObject({ voice: 'm4', language: 'it' });

  await computer.goto(`${app.server.url}/settings/voice`);
  await press(computer, 'Elimina le voci naturali');
  await confirm(computer, 'Elimina');
  await computer.getByRole('button', { name: 'Scarica (148 MB)' }).waitFor();
});
