import type { SpeechProvider } from '@jarvis/ai-engine';
import type { AppError } from '@jarvis/shared';
import { API, type UserEvent } from '@jarvis/types';
import { recordingOf } from '@jarvis/voice-engine/testing';
import { wav } from '@jarvis/voice-engine/wav';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { codeOf } from '../support/errors';
import { Harness, type TestUser } from '../support/harness';
import { FakeEarsHome, FakeVoiceHome, wavOf } from '../support/voice';

const EARS = { params: { model: 'ears' } } as const;
const form = (data: Uint8Array, name = 'frase.wav', type = 'audio/wav') => {
  const sent = new FormData();
  sent.append('file', new Blob([new Uint8Array(data)], { type }), name);
  return sent;
};
const hear = ({ api }: TestUser, data: Uint8Array, name?: string, type?: string) =>
  api.upload(API.transcribe, form(data, name, type)).then(({ text }) => text);

describe('private listening', () => {
  let home: FakeEarsHome;
  let server: Harness;
  let user: TestUser;
  beforeAll(async () => {
    home = new FakeEarsHome(false, () => 'Che ore sono?');
    // With a key of OpenAI the server asks for the consent, and counts the seconds.
    server = await Harness.start({
      env: { OPENAI_API_KEY: 'sk-prova' },
      overrides: { earsHome: home, speech: null },
    });
    user = await server.signUp({ consent: false });
  });
  afterAll(() => server.close());

  it('is suggested, arrives when somebody asks for it, and understands', async () => {
    const { api } = user;
    const events: UserEvent[] = [];
    const connection = new AbortController();
    const listening = api.stream(
      API.watchEvents,
      (event) => events.push(event),
      {},
      { signal: connection.signal },
    );
    await expect.poll(() => events).toHaveLength(1);
    expect(await api.call(API.getCapabilities)).toMatchObject({ speech: false, ears: 'absent' });
    expect(await codeOf(hear(user, wavOf(['ciao'])))).toBe('ai_not_configured');
    expect((await api.call(API.listSuggestions)).items).toMatchObject([
      { key: 'private-listening', action: { type: 'open', data: { screen: 'voice' } } },
    ]);
    // Nothing to wake up yet.
    await api.call(API.wakeOwnModel, EARS);
    expect(home.opened).toBe(0);

    expect(await api.call(API.fetchOwnModel, EARS)).toMatchObject({
      state: 'arriving',
      size: 2_000,
    });
    home.arrive(home.size);
    await expect
      .poll(() => events.filter(({ type }) => type === 'voice.changed'))
      .toEqual([
        { type: 'voice.changed', model: 'ears' },
        { type: 'voice.changed', model: 'ears' },
      ]);
    expect(await api.call(API.getCapabilities)).toMatchObject({ speech: false, ears: 'ready' });
    expect((await api.call(API.listSuggestions)).items).toEqual([]);

    await api.call(API.wakeOwnModel, EARS);
    expect(home.opened).toBe(1);
    // It never leaves the server: there is nothing to consent to, nor to count.
    expect(await hear(user, wavOf(['ciao', 'stop'], { rate: 48_000 }))).toBe('Che ore sono?');
    expect(home.opened).toBe(1);
    expect(home.asked[0]?.rate).toBe(48_000);
    expect(home.asked[0]?.sound).toHaveLength(
      recordingOf(['ciao', 'stop'], { rate: 48_000 }).sound.length,
    );
    expect((await api.call(API.getUsage)).voiceSeconds.used).toBe(0);
    connection.abort();
    await listening;
  });

  it('refuses what it cannot read, and goes on', async () => {
    const broken = wavOf(['ciao']).subarray(0, 40);
    expect(await codeOf(hear(user, broken))).toBe('unsupported_media_type');
    const other = new TextEncoder().encode('Somebody who speaks, in another way');
    expect(await codeOf(hear(user, other, 'frase.m4a', 'audio/mp4'))).toBe(
      'unsupported_media_type',
    );
    expect(await hear(user, wavOf(['ciao']))).toBe('Che ore sono?');
    expect(home.opened).toBe(1);
  });

  it('refuses what would keep everybody else waiting', async () => {
    const before = home.asked.length;
    // Eight thousand samples a second: more than a minute in less than a megabyte.
    const endless = wav([new Float32Array(61 * 8_000)], 8_000);
    expect(await codeOf(hear(user, endless))).toBe('payload_too_large');
    expect(home.asked).toHaveLength(before);

    const { understood } = home;
    let answer: (words: string) => void = () => undefined;
    home.understood = () => new Promise((resolve) => (answer = resolve));
    const refused: string[] = [];
    const heard: string[] = [];
    const all = Array.from({ length: 8 }, () =>
      hear(user, wavOf(['ciao'])).then(
        (words) => heard.push(words),
        (error: unknown) => refused.push((error as AppError).code),
      ),
    );
    await expect.poll(() => refused).toEqual(['rate_limited', 'rate_limited']);
    expect(heard).toEqual([]);
    home.understood = understood;
    answer('Che ore sono?');
    await Promise.all(all);
    expect(heard).toEqual(Array(6).fill('Che ore sono?'));
    expect(await hear(user, wavOf(['ciao']))).toBe('Che ore sono?');
  });

  it('starts again after it has stopped, and can go away', async () => {
    const { api } = user;
    home.breaks = true;
    expect(await codeOf(hear(user, wavOf(['ciao'])))).toBe('internal_error');
    expect(server.takeErrors().join('')).toContain('It does not work any more');
    expect((await api.call(API.getOwnModel, EARS)).problem).toBe(
      "L'ultima volta l'ascolto privato si è fermato.",
    );
    home.breaks = false;
    expect(await hear(user, wavOf(['ciao']))).toBe('Che ore sono?');
    expect(home.opened).toBe(2);

    expect(await api.call(API.removeOwnModel, EARS)).toMatchObject({ state: 'absent' });
    expect(home.closed).toBe(2);
    expect((await api.call(API.getCapabilities)).ears).toBe('absent');
    const { items } = await api.call(API.listAudit, { query: { area: 'voice' } });
    expect(items.map(({ action }) => action)).toEqual(['voice.ears_removed', 'voice.ears_fetched']);
  });
});

it('is told which language each person speaks', async () => {
  const home = new FakeEarsHome(true, ({ language }) => (language === 'it' ? 'Sì.' : 'Yes.'));
  const server = await Harness.start({ overrides: { earsHome: home } });
  const [anna, john] = [await server.signUp(), await server.signUp({ locale: 'en' })];
  expect(await hear(anna, wavOf(['ciao']))).toBe('Sì.');
  expect(await hear(john, wavOf(['ciao']))).toBe('Yes.');
  await john.api.call(API.updateMe, { body: { locale: 'it' } });
  expect(await hear(john, wavOf(['ciao']))).toBe('Sì.');
  await server.close();
});

it('is not said to have stopped when it is thrown away while it listens', async () => {
  const home = new FakeEarsHome(true, () => new Promise(() => undefined));
  const server = await Harness.start({ overrides: { earsHome: home } });
  const user = await server.signUp();
  const asked = codeOf(hear(user, wavOf(['ciao'])));
  await expect.poll(() => home.asked).toHaveLength(1);
  expect(await user.api.call(API.removeOwnModel, EARS)).toMatchObject({ state: 'absent' });
  expect(await asked).toBe('conflict');
  expect(await user.api.call(API.getOwnModel, EARS)).toMatchObject({
    state: 'absent',
    problem: null,
  });
  await server.close();
});

it('leaves what is not waited for any more, and does not take it for a failure', async () => {
  let understand: (text: string) => void = () => undefined;
  const home = new FakeEarsHome(true, () => new Promise((resolve) => (understand = resolve)));
  const server = await Harness.start({ overrides: { earsHome: home } });
  const user = await server.signUp();
  const { api } = user;
  const wait = new AbortController();
  const { signal } = wait;
  const asked = api.upload(API.transcribe, form(wavOf(['ciao'])), {}, { signal });
  await expect.poll(() => home.asked).toHaveLength(1);
  // While somebody goes on speaking, a longer recording takes the place of this one.
  wait.abort();
  expect(await codeOf(asked)).toBe('cancelled');
  await expect.poll(() => home.stopped).toBe(1);
  understand('Ciao');
  const next = hear(user, wavOf(['ciao', 'domani']));
  await expect.poll(() => home.asked).toHaveLength(2);
  understand('Ciao, domani');
  expect(await next).toBe('Ciao, domani');
  expect(home.opened).toBe(1);
  expect((await api.call(API.getOwnModel, EARS)).problem).toBeNull();
  // It fails if the server has written an error.
  await server.close();
});

describe('who hears, when there are more', () => {
  const transcribed: string[] = [];
  const speech = {
    transcribe: ({ mimeType }: { mimeType: string }) => {
      transcribed.push(mimeType);
      return Promise.resolve('Sentito da altri');
    },
  } as unknown as SpeechProvider;

  it('is the one that stays here, when it can', async () => {
    const server = await Harness.start({
      overrides: { earsHome: new FakeEarsHome(true, () => 'Sentito qui'), speech },
    });
    const user = await server.signUp();
    expect(await hear(user, wavOf(['ciao']))).toBe('Sentito qui');
    // An app of before does not send files that it can read.
    const other = new TextEncoder().encode('Somebody who speaks, in another way');
    expect(await hear(user, other, 'frase.m4a', 'audio/mp4')).toBe('Sentito da altri');
    // Who can already be heard has no need of it.
    const { items } = await user.api.call(API.listSuggestions);
    expect(items.map(({ key }) => key)).not.toContain('private-listening');
    await server.close();
  });

  it('never gives to others what was meant to stay here, not even when it breaks', async () => {
    const home = new FakeEarsHome(true);
    home.breaks = true;
    const server = await Harness.start({ overrides: { earsHome: home, speech } });
    const user = await server.signUp();
    const before = transcribed.length;
    expect(await codeOf(hear(user, wavOf(['ciao'])))).toBe('internal_error');
    expect(transcribed).toHaveLength(before);
    server.takeErrors();
    await server.close();
  });

  it('counts the seconds of a recording that is sent to others, not its bytes', async () => {
    const server = await Harness.start({ overrides: { speech } });
    const user = await server.signUp();
    expect((await user.api.call(API.getCapabilities)).ears).toBeNull();
    expect(await codeOf(user.api.call(API.getOwnModel, EARS))).toBe('not_found');
    // One second and a tenth, that at this rate weighs as much as eleven.
    expect(await hear(user, wavOf(['ciao'], { rate: 44_100 }))).toBe('Sentito da altri');
    expect((await user.api.call(API.getUsage)).voiceSeconds.used).toBe(2);
    await server.close();
  });

  it('is suggested after the voice', async () => {
    const server = await Harness.start({
      overrides: { earsHome: new FakeEarsHome(), voiceHome: new FakeVoiceHome(), speech: null },
    });
    const { api } = await server.signUp();
    const { items } = await api.call(API.listSuggestions);
    expect(items.map(({ key }) => key)).toEqual(['natural-voice', 'private-listening']);
    await server.close();
  });
});
