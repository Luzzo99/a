/**
 * The compiled app on a phone, with a real server behind it. Only the AI is simulated.
 * How to prepare the phone and the app: docs/TESTING.md, or .github/workflows/native.yml.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { API } from '@jarvis/types';
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { Harness, type TestUser } from '../../apps/backend/tests/support/harness';
import { callTool } from '../../apps/backend/tests/support/model';
import { answered, asks, FakeProvider, said } from '../support/provider';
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
/** What Android was told about a password that is shown. */
let kinds: number[] = [];

beforeAll(async () => {
  await provider.start();
  server = await Harness.start({ log, overrides: { realtime: provider } });
}, 120_000);

afterAll(async () => {
  await server.close();
  await provider.close();
}, 120_000);

const isIphone = device.platform === 'ios';
/** The computers that simulate an iPhone are slow: it can take minutes to do what takes a moment. */
const see = (text: string, timeout = 60_000): Step => ({
  extendedWaitUntil: { visible: text, timeout: isIphone ? 240_000 : timeout },
});
/** Something of a page that is only now opening. */
const tap = (text: string): Step[] => [see(text), { tapOn: text }];
/**
 * The keyboard may cover what comes next, which can always be reached. What is behind the bar at the bottom
 * is seen all the same: `centerElement` brings it further up.
 */
const reach = (text: string, centerElement = false): Step[] => [
  { scrollUntilVisible: { element: text, timeout: 300_000, centerElement } },
  { tapOn: text },
];
const picture = (name: string): Step => ({ takeScreenshot: `${device.platform}-${name}` });

/** The keyboard that waits for a text: on an iPhone what is typed without it goes lost. */
const ready = (field: string): Step[] => (isIphone ? [reopen(field)] : []);
/** Shown before it is typed, to see what arrives. */
const typePassword: Step[] = [
  { tapOn: 'Mostra la password' },
  ...(isIphone
    ? [reopen('Password'), ...touch(PASSWORD), see('cavallo(--|—|–)blu')]
    : [{ waitForAnimationToEnd: { timeout: 3_000 } }, ...write(PASSWORD, 'Password')]),
];
/** The key of the last field, which goes ahead. */
const go: Step = isIphone ? { tapOn: 'vai|go' } : { pressKey: 'Enter' };
/**
 * Goes to the next field with the key that people touch: for an iPhone the keys of a program are those of
 * a keyboard attached to it.
 */
const goTo = (field: string): Step[] =>
  isIphone ? [{ tapOn: 'avanti|successivo|next' }, ...ready(field)] : next;
/** An iPhone can offer to remember the password. */
const NOT_NOW = 'Non ora|Non adesso|Not Now';
const neverMind: Step[] = isIphone
  ? [see(`Buon.*, Giulia|${NOT_NOW}`), { tapOn: { text: NOT_NOW, optional: true } }]
  : [];
const allowNotifications: Step[] = [
  { tapOn: 'Attiva le notifiche' },
  { tapOn: { text: 'Consenti|Allow', optional: true } },
];
/** The questions of the system before the first conversation. Android hides the app meanwhile. */
const allowVoice: Step[] = isIphone
  ? tap('Consenti|OK|Allow')
  : [
      { tapOn: { id: '.*permission_allow_foreground_only_button' } },
      { tapOn: { id: '.*permission_allow_button' } },
    ];

const LEAVING = 'Dovrai accedere di nuovo su questo dispositivo\\.';
const BOX = 'Chiedi o affida qualcosa a JARVIS';
const NOTES = 'Note \\(facoltativo\\)';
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
      ...write(device.reach(server.url).replace('http://', ''), 'Indirizzo del server'),
      { tapOn: 'Salva' },
      ...reach('.*Crea account'),
      see('Il tuo nome'),
      { tapOn: 'Il tuo nome' },
      ...write('Giulia', 'Il tuo nome'),
      ...goTo('Email'),
      ...write(EMAIL, 'Email'),
      ...goTo('Password'),
      ...typePassword,
      picture('2-account'),
    ]);
    if (!isIphone) kinds = await device.inputTypes();
    await device.use('1-home', [
      ...ready('Password'),
      go,
      ...neverMind,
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
      ...reach('Esci', true),
      see(LEAVING),
      { tapOn: { text: 'Esci', below: LEAVING } },
      see('Password dimenticata\\?'),
      { tapOn: 'Email' },
      ...write(EMAIL, 'Email'),
      ...goTo('Password'),
      ...typePassword,
      picture('4-rientro'),
      go,
      ...neverMind,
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
      { tapOn: BOX },
      ...ready(BOX),
      // More than one line: the box grows, and its button must stay above the keyboard.
      ...write('Segna di chiamare Anna domani mattina, prima di uscire', BOX),
      ...ready(BOX),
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
      ...tap('Cose da fare'),
      ...tap('Nuova cosa da fare'),
      see('Cosa c’è da fare'),
      ...ready('Cosa c’è da fare'),
      ...write('Comprare il latte', 'Cosa c’è da fare'),
      // On the keyboard of a long text an iPhone has no key that closes it.
      { tapOn: NOTES },
      ...write('Intero', NOTES),
      ...ready(NOTES),
      picture('12-modulo'),
      { tapOn: 'Aggiungi' },
      see('Comprare il latte'),
    ]);
    const { items } = await user.api.call(API.listTodos, { query: {} });
    expect(items).toContainEqual(
      expect.objectContaining({ title: 'Comprare il latte', notes: 'Intero' }),
    );
  });

  it('can be used with the largest characters', async () => {
    await device.enlarge(true);
    onTestFinished(() => device.enlarge(false));
    await device.use('7-large', [
      'launchApp',
      see('Buon.*, Giulia', 120_000),
      picture('13-home-grande'),
      { tapOn: 'Attività' },
      ...tap('Cose da fare'),
      see('Comprare il latte'),
      picture('14-attivita-grande'),
      { tapOn: 'Chat' },
      ...reach('.*Segna di chiamare Anna.*'),
      see('Scrivi a JARVIS'),
      see('.*l’ho aggiunto alle cose da fare.*'),
      { tapOn: 'Scrivi a JARVIS' },
      ...ready('Scrivi a JARVIS'),
      picture('15-chat-grande'),
    ]);
  });

  // The last one, so that a keyboard that closes or writes something else does not hide all the rest.
  it('goes from a field to the next, and sends what was typed', async () => {
    process.stdout.write(`\nThe password arrived as ${typed?.password}\n`);
    expect(typed).toMatchObject({ displayName: 'Giulia', email: EMAIL });
    expect(closed).toEqual([]);
    // The keyboard of Android would suggest, and learn, a password that is not said to be one.
    if (!isIphone) expect(kinds.map((kind) => (kind & 0xff0).toString(16))).toContain('90');
    const device = { name: 'Tablet', platform: 'web' } as const;
    const body = { email: EMAIL, password: PASSWORD, device };
    await server.client().call(API.login, { body });
  });
});
