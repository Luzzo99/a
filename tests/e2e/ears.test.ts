import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordingOf, type Word } from '@jarvis/voice-engine/testing';
import type { Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { earsIn } from '../../apps/backend/src/voice/model-folder';
import { earArchive, Publisher } from '../../apps/backend/tests/support/voice';
import { App, checkPages, press, see, textIn, type TestUser } from './support';

/**
 * JARVIS on a computer of one's own understands by himself, also where the browser does not. Only the
 * microphone is of the test: the sound, its trip and who understands it are the real ones, although these
 * ears know four words.
 */

const folder = mkdtempSync(join(tmpdir(), 'jarvis-ears-'));
let publisher: Publisher;
let app: App;
let user: TestUser;
beforeAll(async () => {
  publisher = await new Publisher(earArchive()).start();
  app = await App.start({ overrides: { earsHome: earsIn(folder, { source: publisher.source }) } });
});
beforeEach(async () => {
  user = await app.server.signUp();
});
checkPages(() => app);
afterAll(async () => {
  await app.close();
  await publisher.stop();
  rmSync(folder, { recursive: true, force: true });
});

/** Safari itself has all of this, but not every build of its engine. */
const canBeSpokenTo = (page: Page) =>
  page.evaluate(
    () =>
      typeof MediaStreamAudioDestinationNode === 'function' &&
      typeof AudioWorkletNode === 'function',
  );
const isRecorded = (page: Page) => page.evaluate(() => window.isRecorded());
const says = async (page: Page, ...words: Word[]) => {
  await expect.poll(() => isRecorded(page)).toBe(true);
  const { sound, rate } = recordingOf(words, { before: 0.2, after: 0 });
  await page.evaluate(({ sound, rate }) => window.says(sound, rate), { sound: [...sound], rate });
};
const spoken = (page: Page) => page.evaluate(() => window.spoken.map(({ text }) => text));

it('arrives when it is asked for, and then one talks without touching anything', async ({
  skip,
}) => {
  const { model } = app.server;
  const page = await app.open('/voice', user, { voice: 30, microphone: true });
  skip(!(await canBeSpokenTo(page)), 'Nobody can speak to this browser');
  await see(page, /microfono della tastiera/).waitFor();
  await press(page, 'Attiva l’ascolto privato');
  await press(page, /^Scarica/);
  await see(page, 'Da adesso la ascolto con le mie orecchie, signore.').waitFor();
  await see(page, 'Licenza dell’ascolto privato').waitFor();
  await press(page, 'Indietro');

  model.reply('Piove.', 'Buona giornata.');
  await press(page, 'Parla con JARVIS');
  await see(page, 'La ascolto').waitFor();
  await says(page, 'domani', 'ciao');
  await expect.poll(async () => (await spoken(page)).at(-1)).toBe('Piove.');
  expect(textIn(model.agentRequests.at(-1))).toMatch(/^domani ciao$/i);
  // Then it is the turn of the user again.
  await says(page, 'ciao', 'domani', 'ciao');
  await expect.poll(async () => (await spoken(page)).at(-1)).toBe('Buona giornata.');
  expect(textIn(model.agentRequests.at(-1))).toMatch(/^ciao domani ciao$/i);

  // Who presses does not wait for the pause.
  await expect.poll(() => isRecorded(page)).toBe(true);
  await press(page, 'Spegni il microfono');
  expect(await isRecorded(page)).toBe(false);
});

it('writes what is dictated in a message', async ({ skip }) => {
  const page = await app.open('/', user, { microphone: true });
  skip(!(await canBeSpokenTo(page)), 'Nobody can speak to this browser');
  await press(page, 'Detta un messaggio');
  await says(page, 'ciao', 'domani');
  // The end of the last word is still in the air.
  await press(page, 'Ferma la dettatura');
  const field = page.getByPlaceholder('Chiedi a JARVIS').filter({ visible: true });
  await expect.poll(() => field.inputValue()).toMatch(/^ciao domani$/i);
  expect(await isRecorded(page)).toBe(false);
});
