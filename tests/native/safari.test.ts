/**
 * The web app in the real Safari of an iPhone, with its keyboard: what is used by those who install
 * nothing. Only the AI is simulated. How to prepare the phone: docs/TESTING.md, or safari.yml in
 * .github/workflows.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { API } from '@jarvis/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Harness, PASSWORD, type TestUser } from '../../apps/backend/tests/support/harness';
import { answered, FakeProvider, said } from '../support/provider';
import { FakeSpeech } from '../support/speech';
import { Device, type Step } from './device';

const safari = new Device('com.apple.mobilesafari', 'ios');
const provider = new FakeProvider();
/** The voice arrives when Safari has already forgotten the press, and is still playing much later. */
const speech = new FakeSpeech(120, 3_000);
let server: Harness;
let user: TestUser;

beforeAll(async () => {
  await provider.start();
  server = await Harness.start({
    env: { WEB_DIR: fileURLToPath(new URL('../../apps/mobile/dist', import.meta.url)) },
    overrides: { realtime: provider, speech },
  });
  user = await server.signUp();
}, 120_000);

afterAll(async () => {
  await server.close();
  await provider.close();
});

const see = (text: string, timeout = 30_000): Step => ({
  extendedWaitUntil: { visible: text, timeout },
});
const picture = (name: string): Step => ({ takeScreenshot: `safari-${name}` });
/** Something that Safari may ask, depending on its version. */
const ifAsked = (text: string): Step => ({ tapOn: { text, optional: true } });

describe('JARVIS in Safari', () => {
  it('opens and lets the user in', async () => {
    await safari.use('safari-1-login', [
      { openLink: `${server.url}/login` },
      ifAsked('Continua|Continue'),
      see('Il tuo assistente personale', 90_000),
      picture('1-accesso'),
      { tapOn: 'Email' },
      { inputText: user.user.email },
      { tapOn: 'Password' },
      { inputText: PASSWORD },
      picture('2-tastiera'),
      { pressKey: 'Enter' },
      ifAsked('Non ora|Non adesso|Not Now'),
      see('Buon.*, Mario'),
      picture('3-home'),
    ]);
    const { items } = await user.api.call(API.listSessions);
    expect(items).toHaveLength(2);
  });

  it('keeps the chat above the keyboard', async () => {
    server.model.reply('Ti ascolto volentieri.');
    server.model.reply('Oggi a Genova c’è il **sole**.');
    await safari.use('safari-2-chat', [
      { tapOn: 'Chiedi o affida qualcosa a JARVIS' },
      { inputText: 'Ciao' },
      { tapOn: 'Invia' },
      see('Ti ascolto volentieri\\.'),
      picture('4-chat'),
      { tapOn: 'Scrivi a JARVIS' },
      { inputText: 'Che tempo fa a Genova?' },
      picture('5-chat-tastiera'),
      // Behind the keyboard this would write a letter.
      { tapOn: 'Invia' },
      see('Oggi a Genova c’è il sole\\.'),
      picture('6-risposta'),
    ]);
  });

  it('reads an answer aloud', async () => {
    await safari.use('safari-3-reading', [{ tapOn: 'Ascolta' }, see('Ferma la lettura')]);
    await expect.poll(() => speech.spoken.length, { timeout: 10_000 }).toBe(1);
    await sleep(5_000);
    await safari.use('safari-4-reading', [
      { assertVisible: 'Ferma la lettura' },
      picture('7-lettura'),
      { tapOn: 'Ferma la lettura' },
      see('Ascolta'),
    ]);
  });

  it('talks', async () => {
    await safari.use('safari-5-voice', [
      { openLink: `${server.url}/voice` },
      ifAsked('Consenti|Allow'),
      see('Ti ascolto', 60_000),
      picture('8-voce'),
    ]);
    await provider.send({ type: 'input_audio_buffer.speech_stopped' }, said('u1', 'Che ore sono?'));
    await provider.send(...answered('a1', 'Sono le nove e mezza.'));
    await safari.use('safari-6-voice', [
      see('Sono le nove e mezza\\.'),
      picture('9-voce'),
      { tapOn: 'Chiudi la conversazione' },
    ]);
    await expect.poll(() => provider.ended).toEqual(['rtc_1']);
  });
});
