import { API } from '@jarvis/types';
import type { Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, it } from 'vitest';
import { Network } from '../support/network';
import { App, callTool, checkPages, press, see, type TestUser } from './support';

let app: App;
let user: TestUser;
let network: Network;
let baseURL: string;
beforeAll(async () => {
  app = await App.start();
});
beforeEach(async () => {
  user = await app.server.signUp();
  network = new Network(app.server.url);
  baseURL = await network.start();
});
// The last one declared runs first: the pages close before the network they use.
afterEach(() => network.close());
checkPages(() => app);
afterAll(() => app.close());

const write = async (page: Page, text: string) => {
  await page
    .getByPlaceholder(/Scrivi a JARVIS|Chiedi o affida/)
    .filter({ visible: true })
    .fill(text);
  await page.keyboard.press('Enter');
};

describe('on a bad network', () => {
  it('notices a connection that has gone silent and gets the rest of the answer', async () => {
    const held = app.server.model.hold('Prima parte', ', poi la fine.');
    const page = await app.open('/', user, { baseURL });
    await page.clock.install();
    await write(page, 'Raccontami una storia');
    await see(page, 'Prima parte').waitFor();
    network.goSilent();
    held.release();
    await app.server.idle();
    await page.clock.fastForward(60_000);
    await see(page, 'Prima parte, poi la fine.').waitFor();
  });

  it('works where an answer arrives only once it is complete', async () => {
    network.holding = true;
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'manual' } });
    const page = await app.open('/', user, { baseURL });
    const held = app.server.model.hold('Prima parte', ', poi la fine.');
    await write(page, 'Raccontami una storia');
    await see(page, 'Prima parte').waitFor({ timeout: 20_000 });
    held.release();
    await see(page, 'Prima parte, poi la fine.').waitFor();

    app.server.model.reply(callTool('todo_create', { title: 'Chiamare Anna' }), 'Aggiunto.');
    await write(page, 'Segna di chiamare Anna');
    await press(page, 'Approva');
    await see(page, 'Aggiunto.').waitFor();
  });
});
