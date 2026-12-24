/**
 * The compiled app on a phone, with a real server behind it. Only the AI is simulated.
 * How to prepare the phone and the app: docs/TESTING.md, or .github/workflows/native.yml.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { API } from '@jarvis/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Harness, PASSWORD, type TestUser } from '../../apps/backend/tests/support/harness';
import { callTool } from '../../apps/backend/tests/support/model';
import { answered, asks, FakeProvider, said } from '../support/provider';
import { Device, type Step } from './device';

const device = new Device();
const provider = new FakeProvider();
const EMAIL = 'giulia@example.com';
let server: Harness;
let user: TestUser;

beforeAll(async () => {
  await provider.start();
  server = await Harness.start({ overrides: { realtime: provider } });
}, 120_000);

afterAll(async () => {
  await server.close();
  await provider.close();
});

const see = (text: string, timeout = 20_000): Step => ({
  extendedWaitUntil: { visible: text, timeout },
});
const write = (label: string, text: string): Step[] => [
  { tapOn: label },
  { inputText: text },
  'hideKeyboard',
];
const picture = (name: string): Step => ({ takeScreenshot: `${device.platform}-${name}` });
const say = (text: string): Step[] => [
  { tapOn: 'Chiedi o affida qualcosa a JARVIS|Scrivi a JARVIS' },
  { inputText: text },
  { tapOn: 'Invia' },
];

const allowNotifications: Step[] = [
  { tapOn: 'Attiva le notifiche' },
  { tapOn: { text: 'Consenti|Allow', optional: true } },
];

describe('the app on the phone', () => {
  it('finds the server at home, creates the account and keeps it', async () => {
    await device.use('1-account', [
      { launchApp: { clearState: true, clearKeychain: true } },
      see('Accedi', 60_000),
      picture('1-accesso'),
      { tapOn: 'Server: .*' },
      see('Indirizzo del server'),
      { eraseText: 60 },
      { inputText: device.reach(server.url).replace('http://', '') },
      { tapOn: 'Salva' },
      { tapOn: '.*Crea account' },
      see('Il tuo nome'),
      ...write('Il tuo nome', 'Giulia'),
      ...write('Email', EMAIL),
      ...write('Password', PASSWORD),
      { tapOn: 'Crea account' },
      see('Buon.*, Giulia'),
      picture('2-home'),
      'launchApp',
      see('Buon.*, Giulia', 60_000),
    ]);
    const other = { name: 'Computer', platform: 'web' } as const;
    user = server.asUser(
      await server.client().call(API.login, {
        body: { email: EMAIL, password: PASSWORD, device: other },
      }),
    );
    const { items } = await user.api.call(API.listSessions);
    expect(items.map(({ platform }) => platform).sort()).toEqual([device.platform, 'web']);
  });

  it('answers in the chat, and acts only after a yes', async () => {
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'manual' } });
    server.model.reply(
      callTool('todo_create', { title: 'Chiamare Anna' }),
      '**Fatto**, l’ho aggiunto alle cose da fare.',
    );
    await device.use('2-chat', [
      'launchApp',
      see('Buon.*, Giulia', 60_000),
      ...say('Segna di chiamare Anna'),
      see('Approva'),
      picture('3-conferma'),
      { tapOn: 'Approva' },
      see('.*l’ho aggiunto alle cose da fare.*'),
      picture('4-chat'),
    ]);
    const { items } = await user.api.call(API.listTodos, { query: {} });
    expect(items.map(({ title }) => title)).toEqual(['Chiamare Anna']);
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'assisted' } });
  });

  it('talks with JARVIS', async () => {
    await device.use('3-voice', [
      'launchApp',
      see('Buon.*, Giulia', 60_000),
      { tapOn: 'Parla con JARVIS' },
      see('Ti ascolto', 40_000),
      picture('5-voce'),
    ]);
    await provider.send({ type: 'input_audio_buffer.speech_stopped' }, said('u1', 'Che ore sono?'));
    await provider.send({ type: 'response.created' }, asks('todo_list', {}));
    await expect
      .poll(async () => (await provider.received()).map(({ type }) => type))
      .toEqual(['conversation.item.create', 'response.create']);
    await provider.send(...answered('a1', 'Sono le nove e mezza.'));
    await device.use('4-voice', [
      see('Che ore sono\\?'),
      see('Sono le nove e mezza\\.'),
      picture('6-voce'),
      { tapOn: 'Chiudi la conversazione' },
      see('Buon.*, Giulia'),
    ]);
    await expect.poll(() => provider.ended).toEqual(['rtc_1']);
  });

  it('rings by itself for a reminder, and opens it', async () => {
    const at = new Date(Date.now() + 3 * 60_000);
    at.setSeconds(0, 0);
    await user.api.call(API.createAutomation, {
      body: {
        name: 'Medicina',
        trigger: { type: 'once', at: at.toISOString() },
        action: { type: 'reminder', message: 'Prendi la pastiglia blu' },
      },
    });
    await device.use('5-reminder', [
      'launchApp',
      see('Buon.*, Giulia', 60_000),
      { scrollUntilVisible: { element: 'Medicina', timeout: 30_000 } },
      { runFlow: { when: { visible: 'Attiva le notifiche' }, commands: allowNotifications } },
      picture('7-promemoria'),
      // The phone prepares the reminders a moment after it has read them.
      { waitForAnimationToEnd: { timeout: 5_000 } },
      { pressKey: 'Home' },
    ]);
    await sleep(at.getTime() - Date.now() - (device.platform === 'ios' ? 25_000 : -5_000));
    if (device.platform === 'android') await device.shell('cmd statusbar expand-notifications');
    await device.use('6-reminder', [
      see('Prendi la pastiglia blu', 60_000),
      picture('8-notifica'),
      { tapOn: 'Prendi la pastiglia blu' },
      see('Promemoria'),
      picture('9-aperto'),
    ]);
  });
});
