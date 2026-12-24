import type { SpeechProvider } from '@jarvis/ai-engine';
import { API } from '@jarvis/types';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeGoogle } from '../../apps/backend/tests/support/google';
import { localFetcher, MockServer, type MockRequest } from '../../apps/backend/tests/support/http';
import { App, checkPages, confirm, press, SAFARI, see, type, type TestUser } from './support';

/** A third of a second of silence, that browsers can play. */
function silence(): Uint8Array {
  const samples = 8_000 / 3;
  const wav = Buffer.alloc(44 + Math.floor(samples), 128);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8_000, 24);
  wav.writeUInt32LE(8_000, 28);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  return new Uint8Array(wav);
}

class FakeSpeech implements SpeechProvider {
  readonly heard: { mimeType: string; bytes: number }[] = [];
  readonly spoken: { text: string; voice: string }[] = [];

  async transcribe({ audio, mimeType }: Parameters<SpeechProvider['transcribe']>[0]) {
    this.heard.push({ mimeType, bytes: audio.length });
    return 'Che tempo fa a Genova?';
  }
  async synthesize({ text, voice }: Parameters<SpeechProvider['synthesize']>[0]) {
    this.spoken.push({ text, voice });
    return { audio: silence(), mimeType: 'audio/wav' };
  }
}

/** Home Assistant and a private API. */
function answer({ url, headers }: MockRequest) {
  const allowed = headers.authorization === 'Bearer chiave-giusta-123';
  if (!allowed) return { status: 401, body: { message: 'Unauthorized' } };
  if (url.pathname === '/api/config') {
    return { body: { location_name: 'Casa mia', version: '2026.1' } };
  }
  return { body: [] };
}

const google = new FakeGoogle();
const house = new MockServer(answer);
const speech = new FakeSpeech();
let app: App;
let user: TestUser;
beforeAll(async () => {
  await Promise.all([google.server.start(), house.start()]);
  app = await App.start({
    env: { GOOGLE_CLIENT_ID: 'client-google', GOOGLE_CLIENT_SECRET: 'segreto-google' },
    overrides: { googleUrls: google.urls, fetcher: localFetcher(), speech },
  });
  const { integrations } = app.server.container;
  // The tests choose the port only when the server starts, and have no certificate.
  Reflect.get(integrations, 'options').webOrigins.push(app.server.url);
  Reflect.set(integrations, 'assertSecure', (value: string) => value.replace(/\/+$/, ''));
});
beforeEach(async () => {
  google.reset();
  user = await app.server.signUp();
});
checkPages(() => app);
afterAll(async () => {
  await app.close();
  await Promise.all([google.server.stop(), house.stop()]);
});

const statusOf = async (provider: string) =>
  (await user.api.call(API.listIntegrations)).items.find((item) => item.provider === provider);

describe('Google', () => {
  const openGoogle = async (answerOf: (state: string) => string) => {
    const page = await app.open('/settings/integrations', user);
    await page.context().route('https://accounts.google.com/**', (route) => {
      const state = new URL(route.request().url()).searchParams.get('state') ?? '';
      const back = `${app.server.url}/v1/integrations/google/callback?${answerOf(state)}`;
      return route.fulfill({ contentType: 'text/html', body: `<a href="${back}">Continua</a>` });
    });
    await press(page, /^Google/);
    return page;
  };

  it('is connected with only what the user allows, and disconnected', async () => {
    const page = await openGoogle((state) => `state=${state}&code=codice-valido`);
    await page.getByRole('switch', { name: 'Inviare email' }).click();
    google.granted = google.granted.filter((name) => name !== 'gmail.send');
    const [popup] = await Promise.all([page.waitForEvent('popup'), press(page, 'Collega')]);
    await popup.getByText('Continua').click();
    await see(page, /^Collegato: /).waitFor();
    expect(popup.isClosed()).toBe(true);

    const connected = await statusOf('google');
    expect(connected?.status).toBe('connected');
    const granted = connected?.permissions.filter((item) => item.granted).map((item) => item.scope);
    expect(granted).toContain('google.gmail:read');
    expect(granted).not.toContain('google.gmail:send');

    await press(page, 'Scollega');
    await confirm(page, 'Scollega');
    await see(page, 'Cosa può fare JARVIS').waitFor();
    expect((await statusOf('google'))?.status).toBe('disconnected');
  });

  it('stays out when the user refuses', async () => {
    const page = await openGoogle((state) => `state=${state}&error=access_denied`);
    const [popup] = await Promise.all([page.waitForEvent('popup'), press(page, 'Collega')]);
    await popup.getByText('Continua').click();
    await expect.poll(() => popup.isClosed()).toBe(true);
    await see(page, 'Cosa può fare JARVIS').waitFor();
    expect((await statusOf('google'))?.status).toBe('disconnected');
  });
});

describe('the other services', () => {
  it('connect the smart home, only with a key that works', async () => {
    const page = await app.open('/settings/integrations/home_assistant', user);
    const address = `http://casa.example:${new URL(house.url).port}`;
    await type(page, 'Indirizzo di Home Assistant', address);
    await type(page, 'Token di accesso', 'chiave-sbagliata');
    await press(page, 'Collega');
    await page.getByRole('alert').waitFor();
    app.takeProblems();
    await type(page, 'Token di accesso', 'chiave-giusta-123');
    await press(page, 'Collega');
    await see(page, /^Collegato: Casa mia/).waitFor();
    // The page asks for the permissions one by one, and shows the ones that are given.
    const control = page.getByRole('switch').last();
    const before = await control.isChecked();
    await control.click();
    await expect.poll(() => control.isChecked()).toBe(!before);
  });

  it('say where the calendar of the phone can be connected', async () => {
    const page = await app.open('/settings/integrations/device', user);
    await see(page, 'si collegano dall’app sul telefono').waitFor();
  });
});

describe('the voice in the chat', () => {
  // Only Chromium can pretend to have a microphone.
  it.skipIf(SAFARI)('writes what the user dictates', async () => {
    const page = await app.open('/chat/new', user);
    await press(page, 'Detta un messaggio');
    await page.waitForTimeout(600);
    await press(page, 'Ferma la dettatura');
    const composer = page.getByPlaceholder('Scrivi a JARVIS');
    await expect.poll(() => composer.inputValue()).toBe('Che tempo fa a Genova?');
    expect(speech.heard.at(-1)?.mimeType).toMatch(/^audio\//);
    expect(speech.heard.at(-1)?.bytes).toBeGreaterThan(500);
  });

  it('reads an answer aloud', async () => {
    const page = await app.open('/chat/new', user);
    app.server.model.reply('Oggi a Genova c’è il **sole**.');
    await page.getByPlaceholder('Scrivi a JARVIS').fill('Che tempo fa a Genova?');
    await press(page, 'Invia');
    await see(page, 'Oggi a Genova c’è il sole.').waitFor();
    await press(page, 'Ascolta');
    await expect.poll(() => speech.spoken.at(-1)?.text).toBe('Oggi a Genova c’è il sole.');
    // The button comes back when the reading is over.
    await page.getByRole('button', { name: 'Ascolta', exact: true }).waitFor();
  });

  it('reads the answers aloud when asked to, or leaves them to the screen reader', async () => {
    const page = await app.open('/chat/new', user);
    const composer = page.getByPlaceholder('Scrivi a JARVIS');
    const region = page.getByRole('status');
    app.server.model.reply('Per ora **leggi** tu.');
    await composer.fill('Ciao');
    await press(page, 'Invia');
    await expect.poll(() => region.textContent()).toBe('Per ora leggi tu.');
    expect(speech.spoken.map((item) => item.text)).not.toContain('Per ora leggi tu.');

    const { voice } = await user.api.call(API.getSettings);
    await user.api.call(API.updateSettings, { body: { voice: { ...voice, speakReplies: true } } });
    await page.reload();
    app.server.model.reply('Ora leggo **io**.');
    await composer.fill('Leggi tu');
    await press(page, 'Invia');
    await expect.poll(() => speech.spoken.at(-1)?.text).toBe('Ora leggo io.');
  });

  it('is chosen among those of the server', async () => {
    const page = await app.open('/settings/voice', user);
    await press(page, 'Ascolta Cedar');
    await expect.poll(() => speech.spoken.at(-1)?.voice).toBe('cedar');
    await page.getByRole('switch', { name: 'Leggi le risposte ad alta voce' }).click();
    const settings = async () => (await user.api.call(API.getSettings)).voice.speakReplies;
    await expect.poll(settings).toBe(true);
  });
});
