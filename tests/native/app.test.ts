/**
 * The compiled app on a phone, with a real server behind it. Only the AI is simulated.
 * How to prepare the phone and the app: docs/TESTING.md, or .github/workflows/native.yml.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { API } from '@jarvis/types';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Harness, PASSWORD, type TestUser } from '../../apps/backend/tests/support/harness';
import { callTool } from '../../apps/backend/tests/support/model';
import { answered, asks, FakeProvider, said } from '../support/provider';
import { Device, type Step } from './device';

const device = new Device();
const provider = new FakeProvider();
const EMAIL = 'giulia@example.com';
let server: Harness;
let user: TestUser;
/** What the page of the registration sent. */
let typed: { displayName: string; email: string; password: string } | undefined;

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
/** The keyboard may cover what comes next, which can always be reached. */
const reach = (text: string): Step[] => [
  { scrollUntilVisible: { element: text } },
  { tapOn: text },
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
/** The questions of the system before the first conversation. Android hides the app meanwhile. */
const allowVoice: Step[] =
  device.platform === 'android'
    ? [
        { tapOn: { id: '.*permission_allow_foreground_only_button' } },
        { tapOn: { id: '.*permission_allow_button' } },
      ]
    : [{ tapOn: 'Consenti|OK|Allow' }];

describe('the app on the phone', () => {
  it('finds the server at home, creates the account and keeps it', async () => {
    const register = vi.spyOn(server.container.auth, 'register');
    await device.use('1-account', [
      { launchApp: { clearState: true, clearKeychain: true } },
      see('Accedi', 60_000),
      picture('1-accesso'),
      { tapOn: 'Server: .*' },
      see('Indirizzo del server'),
      { eraseText: 60 },
      { inputText: device.reach(server.url).replace('http://', '') },
      { tapOn: 'Salva' },
      ...reach('.*Crea account'),
      see('Il tuo nome'),
      { tapOn: 'Il tuo nome' },
      // The key of the keyboard goes from each field to the next, and from the last one ahead.
      { inputText: 'Giulia' },
      { pressKey: 'Enter' },
      { inputText: EMAIL },
      { pressKey: 'Enter' },
      { inputText: PASSWORD },
      { tapOn: 'Mostra la password' },
      picture('2-account'),
      { pressKey: 'Enter' },
      see('Buon.*, Giulia'),
      picture('3-home'),
      'launchApp',
      see('Buon.*, Giulia', 60_000),
    ]);
    typed = register.mock.calls[0]?.[0];
    const other = { name: 'Computer', platform: 'web' } as const;
    user = server.asUser(
      await server.client().call(API.login, {
        body: { email: EMAIL, password: typed?.password ?? '', device: other },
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
      picture('4-conferma'),
      { tapOn: 'Approva' },
      see('.*l’ho aggiunto alle cose da fare.*'),
      picture('5-chat'),
    ]);
    const { items } = await user.api.call(API.listTodos, { query: {} });
    expect(items.map(({ title }) => title)).toEqual(['Chiamare Anna']);
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'assisted' } });
  });

  it('talks with JARVIS', async () => {
    const permissions = { all: 'allow', microphone: 'unset', bluetooth: 'unset' };
    await device.use('3-voice', [
      { launchApp: { permissions } },
      see('Buon.*, Giulia', 60_000),
      { tapOn: 'Parla con JARVIS' },
      ...allowVoice,
      see('Ti ascolto', 40_000),
      picture('6-voce'),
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
      picture('7-voce'),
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
      picture('8-promemoria'),
      // The phone prepares the reminders a moment after it has read them.
      { waitForAnimationToEnd: { timeout: 5_000 } },
      { pressKey: 'Home' },
    ]);
    await sleep(at.getTime() - Date.now() - (device.platform === 'ios' ? 25_000 : -5_000));
    if (device.platform === 'android') await device.shell('cmd statusbar expand-notifications');
    await device.use('6-reminder', [
      // Without a special permission Android can be late: https://developer.android.com/develop/background-work/services/alarms
      see('Prendi la pastiglia blu', 150_000),
      picture('9-notifica'),
      { tapOn: 'Prendi la pastiglia blu' },
      // The button of the list of the automations, where the notification leads.
      see('Nuova automazione'),
      picture('10-aperto'),
    ]);
  });

  // The last one, so that a keyboard that writes something else does not hide all the rest.
  it('sends exactly what was typed', () => {
    expect(typed).toMatchObject({ displayName: 'Giulia', email: EMAIL, password: PASSWORD });
  });
});
