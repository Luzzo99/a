import type { SpeechProvider } from '@jarvis/ai-engine';
import { silentLogger } from '@jarvis/shared';
import { API, type UserEvent } from '@jarvis/types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ModelProblem, OwnModel } from '../../src/voice/own-model';
import { codeOf } from '../support/errors';
import { Harness, type TestUser } from '../support/harness';
import { FakeVoiceHome } from '../support/voice';

let home: FakeVoiceHome;
let server: Harness;
let user: TestUser;
beforeAll(async () => {
  home = new FakeVoiceHome();
  // With a key of OpenAI the server asks for the consent, and counts the seconds.
  server = await Harness.start({
    env: { OPENAI_API_KEY: 'sk-prova' },
    overrides: { voiceHome: home, speech: null },
  });
});
beforeEach(async () => {
  user = await server.signUp({ consent: false });
});
afterEach(async () => {
  await user.api.call(API.removeOwnModel, VOICE);
  home.asked.length = 0;
  home.opened = 0;
  home.breaks = false;
});
afterAll(() => server.close());

const VOICE = { params: { model: 'voice' } } as const;
const status = ({ api } = user) => api.call(API.getOwnModel, VOICE);
const speak = (text = 'Ciao', voice?: 'm1' | 'cedar') =>
  user.api
    .download(API.speak, { body: { text, ...(voice ? { voice } : {}) } })
    .then(({ data, mimeType }) => ({ said: new TextDecoder().decode(data), mimeType }));
async function get(): Promise<void> {
  await user.api.call(API.fetchOwnModel, VOICE);
  home.arrive(home.size);
  await expect.poll(async () => (await status()).state).toBe('ready');
}

describe('the natural voice of the server', () => {
  it('arrives when somebody asks for it, and tells it to the devices', async () => {
    const events: UserEvent[] = [];
    const connection = new AbortController();
    const listening = user.api.stream(
      API.watchEvents,
      (event) => events.push(event),
      {},
      { signal: connection.signal },
    );
    await expect.poll(() => events).toHaveLength(1);
    expect(await status()).toEqual({ state: 'absent', received: 0, size: 1_000, problem: null });
    expect(await user.api.call(API.getCapabilities)).toMatchObject({
      speech: false,
      naturalVoice: 'absent',
    });
    expect(await codeOf(speak())).toBe('ai_not_configured');

    expect(await user.api.call(API.fetchOwnModel, VOICE)).toMatchObject({ state: 'arriving' });
    home.arrive(400);
    // Asking for it again changes nothing.
    expect(await user.api.call(API.fetchOwnModel, VOICE)).toMatchObject({
      state: 'arriving',
      received: 400,
    });
    expect((await user.api.call(API.getCapabilities)).naturalVoice).toBe('absent');
    home.arrive(1_000);
    await expect.poll(() => events.map(({ type }) => type)).toContain('voice.changed');
    expect(await status()).toEqual({ state: 'ready', received: 1_000, size: 1_000, problem: null });
    expect((await user.api.call(API.getCapabilities)).naturalVoice).toBe('ready');

    const actions = async () =>
      (await user.api.call(API.listAudit, { query: { area: 'voice' } })).items.map(
        ({ action }) => action,
      );
    expect(await actions()).toEqual(['voice.fetched']);
    expect(await user.api.call(API.removeOwnModel, VOICE)).toMatchObject({ state: 'absent' });
    expect(home.removed).toBeGreaterThan(0);
    expect(await actions()).toEqual(['voice.removed', 'voice.fetched']);
    connection.abort();
    await listening;
  });

  it('reads with the voice, the pace and the language of the user, for free', async () => {
    await get();
    await user.api.call(API.updateSettings, {
      body: { voice: { voice: 'cedar', speed: 1.25, speakReplies: true } },
    });
    // It never leaves the server: there is nothing to consent to, nor to count.
    expect(await speak('Buongiorno, signore.')).toEqual({
      said: 'Buongiorno, signore.',
      mimeType: 'audio/wav',
    });
    expect(home.asked).toEqual([
      { text: 'Buongiorno, signore.', voice: 'jarvis', language: 'it', speed: 1.25 },
    ]);
    await speak('Ciao', 'm1');
    expect(home.asked.at(-1)?.voice).toBe('m1');
    expect((await user.api.call(API.getUsage)).voiceSeconds.used).toBe(0);
  });

  it('says why it did not arrive, in the language of who asks', async () => {
    const other = await server.signUp({ locale: 'en', consent: false });
    await user.api.call(API.fetchOwnModel, VOICE);
    home.arrive(500, new ModelProblem({ it: 'Manca lo spazio', en: 'There is no room' }));
    await expect.poll(async () => (await status()).state).toBe('absent');
    expect((await status()).problem).toBe('Manca lo spazio');
    expect((await status(other)).problem).toBe('There is no room');
    await user.api.call(API.fetchOwnModel, VOICE);
    expect((await status()).problem).toBeNull();
    home.arrive(500, new Error('Something of the computer'));
    await expect.poll(async () => (await status()).state).toBe('absent');
    expect((await status()).problem).toBe('Non sono riuscito a preparare la voce naturale.');
  });

  it('is suggested to who does not have it', async () => {
    const suggested = async () => (await user.api.call(API.listSuggestions)).items;
    expect(await suggested()).toMatchObject([
      {
        key: 'natural-voice',
        kind: 'discover',
        action: { type: 'open', data: { screen: 'voice' } },
      },
    ]);
    await user.api.call(API.fetchOwnModel, VOICE);
    expect(await suggested()).toEqual([]);
    home.arrive(home.size);
    await expect.poll(async () => (await status()).state).toBe('ready');
    expect(await suggested()).toEqual([]);
  });

  it('can be given up while it arrives', async () => {
    await user.api.call(API.fetchOwnModel, VOICE);
    home.arrive(500);
    expect(await user.api.call(API.removeOwnModel, VOICE)).toEqual({
      state: 'absent',
      received: 0,
      size: 1_000,
      problem: null,
    });
  });

  it('starts again after it has stopped', async () => {
    await get();
    home.breaks = true;
    expect(await codeOf(speak())).toBe('internal_error');
    expect(server.takeErrors().join('')).toContain('It does not work any more');
    expect(await status()).toMatchObject({
      state: 'ready',
      problem: "L'ultima volta la voce naturale si è fermata.",
    });
    home.breaks = false;
    expect((await speak()).said).toBe('Ciao');
    expect(home.opened).toBe(2);
    expect((await status()).problem).toBeNull();
  });

  it('wakes up as soon as an answer to read is on its way', async () => {
    await user.api.call(API.setAiConsent, { body: { granted: true } });
    await get();
    const answer = async (voice: 'm2' | 'device', speakReplies: boolean) => {
      await user.api.call(API.updateSettings, {
        body: { voice: { voice, speed: 1, speakReplies } },
      });
      server.model.reply('Certo, signore.');
      await server.say(user, 'Ciao');
      return home.opened;
    };
    expect(await answer('m2', false)).toBe(0);
    expect(await answer('device', true)).toBe(0);
    expect(await answer('m2', true)).toBe(1);
    expect(await answer('m2', true)).toBe(1);
    await server.idle();
  });
});

describe('who has more than one voice', () => {
  it('hears the one that was chosen', async () => {
    const spoken: string[] = [];
    const speech = {
      synthesize: ({ voice }: { voice: string }) => {
        spoken.push(voice);
        return Promise.resolve({ audio: new Uint8Array([1]), mimeType: 'audio/mpeg' });
      },
    } as unknown as SpeechProvider;
    const voices = new FakeVoiceHome(true);
    const both = await Harness.start({ overrides: { voiceHome: voices, speech } });
    const person = await both.signUp();
    const read = (voice: 'sage' | 'm4' | 'device') =>
      person.api.download(API.speak, { body: { text: 'Ciao', voice } });
    await read('sage');
    await read('m4');
    // Who has chosen the voice of the phone does not ask for one, but would not stay without.
    await read('device');
    expect(spoken).toEqual(['sage', 'cedar']);
    expect(voices.asked.map(({ voice }) => voice)).toEqual(['m4']);
    await both.close();
  });

  it('is told where there is no natural voice', async () => {
    const plain = await Harness.start();
    const person = await plain.signUp();
    expect((await person.api.call(API.getCapabilities)).naturalVoice).toBeNull();
    expect(await codeOf(person.api.call(API.getOwnModel, VOICE))).toBe('not_found');
    expect(await codeOf(person.api.call(API.fetchOwnModel, VOICE))).toBe('not_found');
    await plain.close();
  });
});

it('goes to sleep when nobody has anything to say', async () => {
  vi.useFakeTimers();
  try {
    const place = new FakeVoiceHome(true);
    const voice = await OwnModel.voice(place, { logger: silentLogger, quietMs: 60_000 });
    expect(voice.state).toBe('ready');
    voice.wake();
    await vi.advanceTimersByTimeAsync(50_000);
    voice.wake();
    await vi.advanceTimersByTimeAsync(50_000);
    expect([place.opened, place.closed]).toEqual([1, 0]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(place.closed).toBe(1);
    voice.wake();
    expect(place.opened).toBe(2);
    await voice.close();
    expect(place.closed).toBe(2);
  } finally {
    vi.useRealTimers();
  }
});
