/**
 * The web app in the real Safari of an iPhone, with its keyboard: what is used by those who install
 * nothing. Only the AI is simulated. How to prepare the phone: docs/TESTING.md, or safari.yml in
 * .github/workflows.
 */
import { fileURLToPath } from 'node:url';
import { API } from '@jarvis/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Harness, type TestUser } from '../../apps/backend/tests/support/harness';
import { answered, FakeProvider, said } from '../support/provider';
import { FakeSpeech } from '../support/speech';
import {
  Device,
  lasting,
  LETTER,
  next,
  reopen,
  touch,
  watchServer,
  write,
  type Step,
} from './device';

const safari = new Device('com.apple.mobilesafari', 'ios');
const log = watchServer();
const provider = new FakeProvider();
/** The voice arrives when Safari has already forgotten the press, and is still playing much later. */
const speech = new FakeSpeech(120, 3_000);
let server: Harness;
let user: TestUser;
/** Letters of the keyboard on the screen, which are touched one by one. */
const PASSWORD = 'cavalloblu';
/** Whether the keyboard closed when the password was shown. */
let closed: boolean;

beforeAll(async () => {
  await provider.start();
  server = await Harness.start({
    log,
    env: { WEB_DIR: fileURLToPath(new URL('../../apps/mobile/dist', import.meta.url)) },
    overrides: { realtime: provider, speech },
  });
  user = lasting(server, await server.signUp({ password: PASSWORD }));
  // What is read aloud here is only what somebody asks to hear.
  const { voice } = await user.api.call(API.getSettings);
  await user.api.call(API.updateSettings, { body: { voice: { ...voice, speakReplies: false } } });
}, 120_000);

afterAll(async () => {
  await server.close();
  await provider.close();
}, 120_000);

/** The computers that simulate an iPhone are slow: it can take minutes to do what takes a moment. */
const see = (text: string, timeout = 240_000): Step => ({
  extendedWaitUntil: { visible: text, timeout },
});
const picture = (name: string): Step => ({ takeScreenshot: `safari-${name}` });
/** Something that Safari may ask, depending on its version. */
const ifAsked = (text: string): Step => ({ tapOn: { text, optional: true } });
const NOT_NOW = 'Non ora|Non adesso|Not Now';

describe('JARVIS in Safari', () => {
  it('opens and lets the user in', async () => {
    await safari.open(`${server.url}/login`);
    await safari.use('safari-1-login', [
      // The first page can keep a slow computer busy for minutes, in which the phone does not answer.
      { retry: { maxRetries: 3, commands: [see('Accedi|Continua|Continue|Chiudi|Close')] } },
      ifAsked('Continua|Continue'),
      // The advice for who opens Safari for the first time, which goes away touching elsewhere.
      ifAsked('Chiudi|Close'),
      { tapOn: { point: '50%, 12%' } },
      see('Il tuo assistente personale'),
      picture('1-accesso'),
      { tapOn: 'Email' },
      ...write(user.user.email, 'Email'),
      // The box of the password is behind the keyboard, whose key leads there.
      ...next,
      reopen('Password', 'w'),
      { tapOn: 'Mostra la password' },
      picture('2-tastiera'),
      reopen('Password'),
      ...touch(PASSWORD),
      see(PASSWORD),
      { tapOn: 'vai|go' },
      see(`Buon.*, signore|${NOT_NOW}`),
      ifAsked(NOT_NOW),
      see('Buon.*, signore'),
      picture('3-home'),
    ]);
    closed = await safari.missing('safari-1-login', LETTER);
    const { items } = await user.api.call(API.listSessions);
    expect(items).toHaveLength(2);
  });

  it('keeps the chat above the keyboard', async () => {
    server.model.reply('Ti ascolto volentieri.');
    server.model.reply('Oggi a Genova c’è il **sole**.');
    await safari.use('safari-2-chat', [
      { tapOn: 'Chiedi a JARVIS' },
      reopen('Chiedi a JARVIS'),
      ...touch('ciao'),
      { tapOn: 'Invia' },
      see('Ti ascolto volentieri\\.'),
      picture('4-chat'),
      { tapOn: 'Scrivi a JARVIS' },
      reopen('Scrivi a JARVIS'),
      ...touch('meteo'),
      picture('5-chat-tastiera'),
      // Behind the keyboard this would write a letter.
      { tapOn: 'Invia' },
      see('Oggi a Genova c’è il sole\\.'),
      picture('6-risposta'),
    ]);
  });

  it('reads an answer aloud', async () => {
    await safari.use('safari-3-reading', [
      { tapOn: 'Ascolta' },
      see('Ferma la lettura'),
      // It must go on for all this time.
      { extendedWaitUntil: { notVisible: 'Ferma la lettura', timeout: 8_000, optional: true } },
      { assertVisible: 'Ferma la lettura' },
      picture('7-lettura'),
      { tapOn: 'Ferma la lettura' },
      see('Ascolta'),
    ]);
    expect(speech.spoken).toHaveLength(1);
  });

  it('talks', async () => {
    await safari.open(`${server.url}/voice`);
    const steps = safari.use('safari-4-voice', [
      see('La ascolto|Consenti|Allow'),
      ifAsked('Consenti|Allow'),
      see('La ascolto'),
      picture('8-voce'),
      see('Sono le nove e mezza\\.'),
      picture('9-voce'),
      { tapOn: 'Chiudi la conversazione' },
    ]);
    await safari.pictured('safari-4-voice', 'safari-8-voce', steps);
    await provider.send({ type: 'input_audio_buffer.speech_stopped' }, said('u1', 'Che ore sono?'));
    await provider.send(...answered('a1', 'Sono le nove e mezza.'));
    await steps;
    await expect.poll(() => provider.ended).toEqual(['rtc_1']);
  });

  // The last one, so that it does not hide all the rest.
  it('goes on with a password after a look at it', () => {
    expect(closed).toBe(false);
  });
});
