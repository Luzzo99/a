import { API } from '@jarvis/types';
import { devices, type Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  App,
  callTool,
  checkPages,
  collectNotices,
  press,
  see,
  write,
  type TestUser,
} from './support';

/** The conversation in writing, whose answers JARVIS says aloud by himself. */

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

/** What the browser has said so far, and how much of it was heard. */
const spoken = (page: Page) =>
  page.evaluate(() => window.spoken.map(({ text, heard }) => ({ text, heard })));
const texts = async (page: Page) => (await spoken(page)).map(({ text }) => text);
/** Nothing more is said from now on. */
async function staysSilent(page: Page): Promise<void> {
  const before = await spoken(page);
  await page.waitForTimeout(1_000);
  expect(await spoken(page)).toEqual(before);
}
const speaksByItself = async () => (await user.api.call(API.getSettings)).voice.speakReplies;

describe('a reminder', () => {
  const HOUR = 3_600_000;
  const remind = async (message: string) => {
    const at = new Date(Date.now() + HOUR).toISOString();
    const { automation } = await user.api.call(API.createAutomation, {
      body: {
        name: 'Promemoria',
        trigger: { type: 'once', at },
        action: { type: 'reminder', message },
      },
    });
    await user.api.call(API.runAutomation, { params: { id: automation.id } });
  };

  it('is said as soon as the browser lets him, and a touch on the nucleus silences him', async () => {
    const page = await app.open('/', user, { voice: 150 });
    await see(page, 'Tocchi il nucleo per parlare').waitFor();
    await remind('Annaffiare le piante e il prato, prima che faccia buio');
    await page.getByRole('alert').getByText('Annaffiare le piante').waitFor();
    await page.waitForTimeout(2_500);
    // Nobody has touched the page yet.
    expect(await texts(page)).toEqual([]);
    await see(page, /, signore$/).click();
    await expect
      .poll(async () => (await spoken(page))[0]?.heard)
      .toContain('Signore, un promemoria:');
    await see(page, 'Un tocco e mi fermo').waitFor();
    await press(page, 'Interrompi JARVIS');
    await see(page, 'Tocchi il nucleo per parlare').waitFor();
    await staysSilent(page);
    expect(await texts(page)).toHaveLength(1);
  });

  it('comes after the answer, and is what the user talks about then', async () => {
    const { model } = app.server;
    const page = await app.open('/', user, { voice: 30 });
    const writing = model.hold('A Torino piove. Porta', ' l’ombrello.');
    await write(page, 'Che tempo fa domani');
    await writing.started;
    await expect.poll(() => texts(page)).toEqual(['A Torino piove.']);
    await remind('Chiamare il medico');
    // It is for a screen reader too, but this one is left to JARVIS.
    await page.getByRole('button', { name: 'Chiamare il medico' }).waitFor();
    await staysSilent(page);
    writing.release();
    const all = [
      'A Torino piove.',
      'Porta l’ombrello.',
      'Signore, un promemoria: Chiamare il medico',
    ];
    await expect.poll(() => texts(page)).toEqual(all);

    model.reply('Tra dieci minuti glielo ricordo.');
    await write(page, 'Ricordamelo tra dieci minuti');
    await expect
      .poll(async () => (await texts(page)).at(-1))
      .toBe('Tra dieci minuti glielo ricordo.');
    expect(model.agentRequests.at(-1)?.system).toContain('«Promemoria: Chiamare il medico»');
  });
});

describe('the chat', () => {
  it('is answered aloud from the first message, before the end of the answer', async () => {
    const { model } = app.server;
    const page = await app.open('/', user, { voice: 30 });
    const writing = model.hold('A Torino piove. Porta', ' l’ombrello, signore.');
    await write(page, 'Che tempo fa domani');
    await writing.started;
    await expect.poll(() => texts(page)).toEqual(['A Torino piove.']);
    writing.release();
    await expect.poll(() => texts(page)).toEqual(['A Torino piove.', 'Porta l’ombrello, signore.']);
    await see(page, 'A Torino piove. Porta l’ombrello, signore.').waitFor();
    const system = model.agentRequests[0]?.system ?? '';
    expect(system).toContain("L'app legge la risposta ad alta voce");
    expect(system).toContain('Appellativo scelto: «signore»');

    model.reply('Dodici gradi.');
    await write(page, 'Farà freddo?');
    await expect.poll(async () => (await texts(page)).at(-1)).toBe('Dodici gradi.');
  });

  it('is silent at a touch of the button or of the field', async () => {
    const { model } = app.server;
    const answer =
      'La carbonara vuole guanciale, uova e pecorino. Si comincia dal guanciale, che va in padella senza olio. Poi si cuoce la pasta.';
    const page = await app.open('/', user, { voice: 150 });
    model.reply(answer);
    await write(page, 'Come si fa la carbonara');
    await expect.poll(async () => (await spoken(page))[0]?.heard).toContain('guanciale,');
    await press(page, 'Interrompi la risposta');
    await staysSilent(page);
    expect(await spoken(page)).toHaveLength(1);
    // The answer is there to be read.
    await see(page, 'Poi si cuoce la pasta').waitFor();
    await page.getByRole('button', { name: 'Invia', exact: true }).waitFor();

    model.reply(answer);
    await write(page, 'Ripeti');
    await expect.poll(async () => (await spoken(page))[1]?.heard).toContain('guanciale,');
    await page.getByPlaceholder('Scrivi a JARVIS').tap();
    await staysSilent(page);
    expect(await spoken(page)).toHaveLength(2);
  });

  it('can be only in writing, and remembers it', async () => {
    const { model } = app.server;
    const page = await app.open('/chat/new', user, { voice: 30 });
    await see(page, 'Come posso aiutarla, signore?').waitFor();
    await press(page, 'Rispondi solo per iscritto');
    await expect.poll(speaksByItself).toBe(false);
    model.reply('Sono le nove.');
    await write(page, 'Che ore sono?');
    await see(page, 'Sono le nove.').waitFor();
    await page.reload();
    await see(page, 'Sono le nove.').waitFor();
    await press(page, 'Rispondi a voce');
    await expect.poll(speaksByItself).toBe(true);
    // What was there already is not read again.
    expect(await texts(page)).toEqual([]);
    model.reply('Le dieci.');
    await write(page, 'E adesso?');
    await expect.poll(() => texts(page)).toEqual(['Le dieci.']);
  });

  it('waits for a touch when the browser has not had one yet', async () => {
    const { model } = app.server;
    model.reply('Eccomi.');
    const { conversationId } = await app.server.say(user, 'Ci sei?');
    const { openStreams } = app.server.container.metrics;
    const before = (await openStreams.get()).values[0]?.value ?? 0;
    const page = await app.open(`/chat/${conversationId}`, user, { voice: 30 });
    await see(page, 'Eccomi.').waitFor();
    await expect
      .poll(async () => (await openStreams.get()).values[0]?.value)
      .toBeGreaterThan(before);
    model.reply('Sono le nove.');
    // From another device.
    await app.server.say(user, 'Che ore sono?', conversationId);
    const listen = page.getByRole('button', { name: 'Ascolta la risposta', exact: true });
    await listen.waitFor();
    await see(page, 'Sono le nove.').waitFor();
    expect(await texts(page)).toEqual([]);
    await listen.click();
    await expect.poll(() => texts(page)).toEqual(['Sono le nove.']);
    await listen.waitFor({ state: 'detached' });
  });

  it('asks aloud for a confirmation, and tells an iPhone how to hear him', async () => {
    const { model } = app.server;
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'manual' } });
    const { userAgent } = devices['iPhone 15'] ?? { userAgent: '' };
    const page = await app.open('/', user, { voice: 20, userAgent });
    const hint = 'Non mi sente? Alzi il volume e tolga la modalità silenziosa.';
    let notices = await collectNotices(page);
    model.reply(
      { ...callTool('todo_create', { title: 'Chiamare Anna' }), text: 'Lo segno.' },
      'Fatto, signore.',
    );
    await write(page, 'Segna di chiamare Anna');
    const request = 'Mi serve una sua conferma, signore.';
    await expect.poll(() => texts(page)).toEqual(['Lo segno.', request]);
    await press(page, 'Approva');
    await expect.poll(() => texts(page)).toEqual(['Lo segno.', request, 'Fatto, signore.']);
    expect(await notices()).toContain(hint);

    // Once is enough.
    await page.reload();
    notices = await collectNotices(page);
    model.reply('Di niente.');
    await write(page, 'Grazie');
    await expect.poll(() => texts(page)).toEqual(['Di niente.']);
    await page.waitForTimeout(500);
    expect(await notices()).toEqual([]);
  });
});
