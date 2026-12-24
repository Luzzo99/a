import { API } from '@jarvis/types';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { answered, asks, FakeProvider, said } from '../support/provider';
import { App, checkPages, SAFARI, type TestUser } from './support';

const provider = new FakeProvider();
let app: App;
let user: TestUser;
beforeAll(async () => {
  if (!SAFARI) await provider.start();
  app = await App.start({ overrides: { realtime: provider } });
});
beforeEach(async () => {
  provider.sessions = [];
  provider.ended = [];
  user = await app.server.signUp();
});
checkPages(() => app);
afterAll(async () => {
  await app.close();
  if (!SAFARI) await provider.close();
});

const typesOf = async () => (await provider.received()).map(({ type }) => type);

// Only Chromium can pretend to have a microphone.
describe.skipIf(SAFARI)('a spoken conversation', () => {
  it('connects, listens, answers and leaves its transcript', async () => {
    const page = await app.open('/', user);
    await page.getByRole('button', { name: 'Parla con JARVIS' }).first().click();
    await page.getByText('Ti ascolto').waitFor();
    await expect.poll(() => provider.loudness()).toBeGreaterThan(0);

    await provider.send({ type: 'input_audio_buffer.speech_started' });
    await provider.send({ type: 'input_audio_buffer.speech_stopped' }, said('u1', 'Che ore sono?'));
    await page.getByText('Che ore sono?').waitFor();
    await provider.send(...answered('a1', 'Sono le nove e mezza.'));
    await page.getByText('Sono le nove e mezza.').waitFor();
    await page.getByText('Parla per interrompermi').waitFor();
    await provider.send({ type: 'output_audio_buffer.stopped' });
    await page.getByText('Ti ascolto').waitFor();

    await page.getByRole('button', { name: 'Chiudi la conversazione' }).click();
    await expect.poll(() => provider.ended).toEqual(['rtc_1']);
    const { items } = await user.api.call(API.listConversations, { query: {} });
    const { items: messages } = await user.api.call(API.listMessages, {
      params: { id: items[0]?.id ?? '' },
      query: {},
    });
    expect(messages.map(({ role, content }) => [role, content])).toEqual([
      ['assistant', 'Sono le nove e mezza.'],
      ['user', 'Che ore sono?'],
    ]);
  });

  it('is silent when the microphone is off and can be interrupted', async () => {
    const page = await app.open('/voice', user);
    await page.getByText('Ti ascolto').waitFor();
    await expect.poll(() => provider.loudness()).toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Spegni il microfono' }).click();
    await page.getByText('Microfono spento').waitFor();
    await expect.poll(() => provider.loudness(), { timeout: 5_000 }).toBeLessThan(0.001);
    await page.getByRole('button', { name: 'Accendi il microfono' }).click();

    await provider.send({ type: 'response.created' }, { type: 'output_audio_buffer.started' });
    await page.getByText('Parla per interrompermi').waitFor();
    await page.getByRole('button', { name: 'Interrompi JARVIS' }).last().click();
    await expect.poll(typesOf).toEqual(['response.cancel', 'output_audio_buffer.clear']);
    await page.getByText('Ti ascolto').waitFor();
  });

  it('runs tools and asks for a confirmation on the screen', async () => {
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'manual' } });
    const page = await app.open('/voice', user);
    await page.getByText('Ti ascolto').waitFor();

    await provider.send({ type: 'response.created' }, asks('todo_list', {}));
    await expect.poll(typesOf).toEqual(['conversation.item.create', 'response.create']);
    await provider.send(...answered('a1', 'Non hai nulla da fare.'));

    await provider.send(
      { type: 'response.created' },
      asks('todo_create', { title: 'Comprare il latte' }),
    );
    await page.getByRole('button', { name: 'Approva' }).waitFor();
    // The decision arrives while it is still speaking: the news waits for its turn.
    await expect.poll(typesOf).toHaveLength(4);
    await provider.send({ type: 'response.created' });
    await page.getByRole('button', { name: 'Approva' }).click();
    await expect.poll(typesOf).toHaveLength(5);
    await provider.send(...answered('a2', 'Mi serve il tuo consenso.').slice(1));
    await expect.poll(typesOf).toHaveLength(6);
    expect((await typesOf()).slice(4)).toEqual(['conversation.item.create', 'response.create']);
    const told = (await provider.received()).at(4)?.item?.content?.[0]?.text;
    expect(told).toContain('Comprare il latte');
    await page.getByRole('button', { name: 'Approva' }).waitFor({ state: 'detached' });
    const { items } = await user.api.call(API.listTodos, { query: {} });
    expect(items.map(({ title }) => title)).toEqual(['Comprare il latte']);
  });
});

it('explains why a spoken conversation cannot begin', async () => {
  const page = await app.open('/', user);
  await page.addInitScript(() => {
    const reason = sessionStorage.getItem('reason') ?? '';
    if (reason === 'http') Object.defineProperty(window, 'isSecureContext', { value: false });
    MediaDevices.prototype.getUserMedia = () => Promise.reject(new DOMException('No', reason));
  });
  for (const [reason, explanation] of [
    ['NotAllowedError', 'Senza microfono non posso ascoltarti'],
    ['NotFoundError', 'Non trovo un microfono'],
    ['http', 'solo agli indirizzi https'],
  ] as const) {
    await page.evaluate((value) => sessionStorage.setItem('reason', value), reason);
    await page.goto(`${app.server.url}/voice`);
    await page.getByText(explanation).waitFor();
  }
  expect(provider.sessions).toHaveLength(2);
  const { voiceSeconds } = await user.api.call(API.getUsage);
  expect(voiceSeconds.used).toBe(0);
});
