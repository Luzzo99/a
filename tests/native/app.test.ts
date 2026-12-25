/**
 * The compiled app on a phone, with a real server behind it. Only the AI is simulated.
 * How to prepare the phone and the app: docs/TESTING.md, or .github/workflows/native.yml.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { API } from '@jarvis/types';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Harness, type TestUser } from '../../apps/backend/tests/support/harness';
import { callTool } from '../../apps/backend/tests/support/model';
import { answered, asks, FakeProvider, said } from '../support/provider';
import { Device, lasting, LETTER, next, reopen, watchServer, type Step } from './device';

const device = new Device();
const log = watchServer();
const provider = new FakeProvider();
const EMAIL = 'giulia@example.com';
/** While it is shown, an iPhone can turn the two hyphens into a long one. */
const PASSWORD = 'cavallo--blu';
let server: Harness;
let user: TestUser;
/** What the page of the registration sent. */
let typed: { displayName: string; email: string; password: string } | undefined;
/** Where the keyboard of an iPhone closed instead of waiting for what follows. */
const closed: string[] = [];

beforeAll(async () => {
  await provider.start();
  server = await Harness.start({ log, overrides: { realtime: provider } });
}, 120_000);

afterAll(async () => {
  await server.close();
  await provider.close();
}, 120_000);

const see = (text: string, timeout = 60_000): Step => ({
  extendedWaitUntil: { visible: text, timeout },
});
/** The keyboard may cover what comes next, which can always be reached. */
const reach = (text: string): Step[] => [
  { scrollUntilVisible: { element: text, timeout: 120_000 } },
  { tapOn: text },
];
const picture = (name: string): Step => ({ takeScreenshot: `${device.platform}-${name}` });

const isIphone = device.platform === 'ios';
/** The keyboard that waits for a text: on an iPhone what is typed without it goes lost. */
const ready = (field: string): Step[] => (isIphone ? [reopen(field)] : []);
/**
 * Shown before it is typed: of what a program writes in the box of a hidden password an iPhone can keep
 * only the last letter, https://docs.maestro.dev/troubleshooting/known-issues
 */
const typePassword: Step[] = [
  { tapOn: 'Mostra la password' },
  ...ready('Password'),
  { inputText: PASSWORD },
];
/**
 * Goes to the next field with the key that people touch: for an iPhone the keys of a program are those of
 * a keyboard attached to it.
 */
const goTo = (field: string): Step[] =>
  isIphone ? [{ tapOn: 'avanti|successivo|next' }, ...ready(field)] : next;
/** An iPhone can offer to remember the password. */
const neverMind: Step = { tapOn: { text: 'Non ora|Non adesso|Not Now', optional: true } };
const allowNotifications: Step[] = [
  { tapOn: 'Attiva le notifiche' },
  { tapOn: { text: 'Consenti|Allow', optional: true } },
];
/** The questions of the system before the first conversation. Android hides the app meanwhile. */
const allowVoice: Step[] = isIphone
  ? [{ tapOn: 'Consenti|OK|Allow' }]
  : [
      { tapOn: { id: '.*permission_allow_foreground_only_button' } },
      { tapOn: { id: '.*permission_allow_button' } },
    ];

/** An iPhone reads the whole notification as one text. */
const RINGING = isIphone ? '.*Prendi la pastiglia blu.*' : 'Prendi la pastiglia blu';

describe('the app on the phone', () => {
  it('finds the server at home, creates the account and keeps it', async () => {
    const register = vi.spyOn(server.container.auth, 'register');
    await device.use('1-account', [
      { launchApp: { clearState: true, clearKeychain: true } },
      see('Accedi', 120_000),
      picture('1-accesso'),
      { tapOn: 'Server: .*' },
      see('Indirizzo del server'),
      { eraseText: 60 },
      { inputText: device.reach(server.url).replace('http://', '') },
      { tapOn: 'Salva' },
      ...reach('.*Crea account'),
      see('Il tuo nome'),
      { tapOn: 'Il tuo nome' },
      { inputText: 'Giulia' },
      ...goTo('Email'),
      { inputText: EMAIL },
      ...goTo('Password'),
      ...typePassword,
      picture('2-account'),
      // From the last field the key goes ahead.
      { pressKey: 'Enter' },
      ...(isIphone ? [neverMind] : []),
      see('Buon.*, Giulia', 90_000),
      picture('3-home'),
      'launchApp',
      see('Buon.*, Giulia', 120_000),
    ]);
    if (await device.missing('1-account', LETTER)) closed.push('1-account');
    typed = register.mock.calls[0]?.[0];
    const other = { name: 'Computer', platform: 'web' } as const;
    const body = { email: EMAIL, password: typed?.password ?? '', device: other };
    user = lasting(server, server.asUser(await server.client().call(API.login, { body })));
    const { items } = await user.api.call(API.listSessions);
    expect(items.map(({ platform }) => platform).sort()).toEqual([device.platform, 'web']);
  });

  it('leaves the account and signs in again', async () => {
    await device.use('2-access', [
      { tapOn: 'Altro' },
      ...reach('Esci'),
      { tapOn: { text: 'Esci', below: 'Dovrai accedere di nuovo su questo dispositivo\\.' } },
      see('Password dimenticata\\?'),
      { tapOn: 'Email' },
      { inputText: EMAIL },
      ...goTo('Password'),
      ...typePassword,
      picture('4-rientro'),
      { pressKey: 'Enter' },
      ...(isIphone ? [neverMind] : []),
      see('Buon.*, Giulia', 90_000),
    ]);
    if (await device.missing('2-access', LETTER)) closed.push('2-access');
  });

  it('answers in the chat, and acts only after a yes', async () => {
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'manual' } });
    server.model.reply(
      callTool('todo_create', { title: 'Chiamare Anna' }),
      '**Fatto**, l’ho aggiunto alle cose da fare.',
    );
    await device.use('2-chat', [
      'launchApp',
      see('Buon.*, Giulia', 120_000),
      { tapOn: 'Chiedi o affida qualcosa a JARVIS' },
      ...ready('Chiedi o affida qualcosa a JARVIS'),
      // More than one line: the box grows, and its button must stay above the keyboard.
      { inputText: 'Segna di chiamare Anna domani mattina, prima di uscire' },
      picture('4-scritto'),
      { tapOn: 'Invia' },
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
    const steps = device.use('3-voice', [
      { launchApp: { permissions } },
      see('Buon.*, Giulia', 120_000),
      { tapOn: 'Parla con JARVIS' },
      ...allowVoice,
      see('Ti ascolto'),
      picture('6-voce'),
      see('Che ore sono\\?'),
      see('Sono le nove e mezza\\.'),
      picture('7-voce'),
      { tapOn: 'Chiudi la conversazione' },
      see('Buon.*, Giulia'),
      // The nucleus of the Home rested meanwhile: here it must be back.
      picture('8-home'),
    ]);
    await device.pictured('3-voice', `${device.platform}-6-voce`, steps);
    await provider.send({ type: 'input_audio_buffer.speech_stopped' }, said('u1', 'Che ore sono?'));
    await provider.send({ type: 'response.created' }, asks('todo_list', {}));
    await expect
      .poll(async () => (await provider.received()).map(({ type }) => type), { timeout: 60_000 })
      .toEqual(['conversation.item.create', 'response.create']);
    await provider.send(...answered('a1', 'Sono le nove e mezza.'));
    await steps;
    await expect.poll(() => provider.ended).toEqual(['rtc_1']);
  });

  it('rings by itself for a reminder, and opens it', async () => {
    // Later than what comes before it, which on the simulated iPhone takes minutes.
    const at = new Date(Date.now() + (isIphone ? 15 : 4) * 60_000);
    at.setSeconds(0, 0);
    await user.api.call(API.createAutomation, {
      body: {
        name: 'Medicina',
        trigger: { type: 'once', at: at.toISOString() },
        action: { type: 'reminder', message: 'Prendi la pastiglia blu' },
      },
    });
    await device.use('4-reminder', [
      'launchApp',
      see('Buon.*, Giulia', 120_000),
      { scrollUntilVisible: { element: 'Medicina', timeout: 120_000 } },
      { runFlow: { when: { visible: 'Attiva le notifiche' }, commands: allowNotifications } },
      picture('9-promemoria'),
      // The phone prepares the reminders a moment after it has read them.
      { waitForAnimationToEnd: { timeout: 5_000 } },
      { pressKey: 'Home' },
    ]);
    await sleep(at.getTime() - Date.now() + 5_000);
    // From the top edge of the screen come those that have already rung.
    if (!isIphone) await device.shell('cmd statusbar expand-notifications');
    await device.use('5-reminder', [
      ...(isIphone ? [{ swipe: { start: '50%, 0%', end: '50%, 80%' } }] : []),
      // Without a special permission Android can be late: https://developer.android.com/develop/background-work/services/alarms
      see(RINGING, 240_000),
      picture('10-notifica'),
      { tapOn: RINGING },
      // The button of the list of the automations, where the notification leads.
      see('Nuova automazione'),
      picture('11-aperto'),
    ]);
  });

  it('saves a form without closing the keyboard', async () => {
    await device.use('6-form', [
      'launchApp',
      see('Buon.*, Giulia', 120_000),
      { tapOn: 'Attività' },
      { tapOn: 'Cose da fare' },
      { tapOn: 'Nuova cosa da fare' },
      see('Cosa c’è da fare'),
      ...ready('Cosa c’è da fare'),
      { inputText: 'Comprare il latte' },
      // On the keyboard of a long text an iPhone has no key that closes it.
      { tapOn: 'Note \\(facoltativo\\)' },
      { inputText: 'Intero' },
      picture('12-modulo'),
      { tapOn: 'Aggiungi' },
      see('Comprare il latte'),
    ]);
    const { items } = await user.api.call(API.listTodos, { query: {} });
    expect(items).toContainEqual(
      expect.objectContaining({ title: 'Comprare il latte', notes: 'Intero' }),
    );
  });

  // The last one, so that a keyboard that closes or writes something else does not hide all the rest.
  it('goes from a field to the next, and sends what was typed', async () => {
    process.stdout.write(`\nThe password arrived as ${typed?.password}\n`);
    expect(typed).toMatchObject({ displayName: 'Giulia', email: EMAIL });
    expect(closed).toEqual([]);
    const device = { name: 'Tablet', platform: 'web' } as const;
    const body = { email: EMAIL, password: PASSWORD, device };
    await server.client().call(API.login, { body });
  });
});
