import type { BrowserContext, Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebPushSender } from '../../apps/backend/src/notifications/web-push';
import { FakeBrowser, FakePushService } from '../../apps/backend/tests/support/web-push';
import { App, checkPages, confirm, press, SAFARI, see, type TestUser } from './support';

const service = new FakePushService();
const web = new WebPushSender({
  config: {
    jwtSecret: new TextEncoder().encode('un segreto lungo abbastanza per le prove'),
    publicUrl: 'https://jarvis.example.com',
    contacts: { privacyUrl: null, termsUrl: null, supportEmail: null },
  },
  fetcher: service,
  clock: () => new Date(),
});
const OFF = 'Su questo dispositivo le notifiche non sono attive.';
const TURN_ON = 'Attiva le notifiche';
const SETTINGS = '/settings/notifications';
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';

let app: App;
let user: TestUser;
let browser: FakeBrowser;
beforeAll(async () => {
  // The smaller version of the browser, which the other tests use, has no notifications.
  app = await App.start({ channel: 'chromium', overrides: { pushSenders: { web } } });
});
beforeEach(async () => {
  service.received.length = 0;
  browser = new FakeBrowser();
  user = await app.server.signUp();
});
checkPages(() => app);
afterAll(() => app.close());

/** Opens a page whose browser gets its address from here: the real one is given by its maker. */
async function open(path: string): Promise<Page> {
  // Those that allow something refuse everything else.
  const page = await app.open(path, user, { permissions: undefined });
  await page.addInitScript((subscription) => {
    PushManager.prototype.subscribe = function (options) {
      Object.assign(window, { asked: options });
      return Promise.resolve({ toJSON: () => JSON.parse(subscription) } as PushSubscription);
    };
  }, browser.subscription);
  await page.reload();
  return page;
}

const allow = (page: Page) => page.context().grantPermissions(['notifications']);
const isRegistered = () =>
  app.server.db
    .query('select 1 from push_devices where user_id = $1', [user.user.id])
    .then(({ rowCount }) => rowCount === 1);

const worker = async (context: BrowserContext) =>
  context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));

/** What the phone shows, outside of the page. */
const shown = async (context: BrowserContext) =>
  (await worker(context)).evaluate(async () =>
    (
      await (
        self as unknown as { registration: ServiceWorkerRegistration }
      ).registration.getNotifications()
    ).map(({ title, body }) => ({ title, body })),
  );

/** No program can touch a notification: this is what the browser says when somebody does. */
const touch = async (context: BrowserContext): Promise<string | undefined> =>
  (await worker(context)).evaluate(async () => {
    const scope = self as unknown as {
      registration: ServiceWorkerRegistration;
      clients: { openWindow: (address: string) => Promise<null> };
      dispatchEvent: (event: Event) => boolean;
      NotificationEvent: new (type: string, options: object) => Event;
    };
    let opened: string | undefined;
    scope.clients.openWindow = (address) => {
      opened = address;
      return Promise.resolve(null);
    };
    const [notification] = await scope.registration.getNotifications();
    scope.dispatchEvent(new scope.NotificationEvent('notificationclick', { notification }));
    await new Promise((resolve) => setTimeout(resolve, 200));
    return opened;
  });

/** What the worker is doing with the message that it receives next. */
type Working = typeof globalThis & {
  ExtendableEvent: { prototype: { waitUntil: (work: Promise<unknown>) => void } };
  handled: Promise<void>;
};

/**
 * Has the server send a notification, and the browser receive what has reached its service, until
 * the worker has dealt with it: a browser asked for what it shows while it is about to show
 * something can lose it. Gives the errors of the worker, which are not of any page.
 */
async function notify(page: Page, title: string): Promise<string[]> {
  await app.server.container.notifications.notify(user.user.id, {
    kind: 'reminder',
    text: () => ({ title, body: 'Un minuto fa' }),
    data: { screen: 'automations' },
    dedupeKey: `prova:${title}`,
  });
  await app.server.idle();
  const message = browser.read(service.received.at(-1)!.body);
  const tools = await page.context().newCDPSession(page);
  const registration = new Promise<string>((resolve) => {
    tools.on('ServiceWorker.workerRegistrationUpdated', ({ registrations: [found] }) => {
      if (found) resolve(found.registrationId);
    });
  });
  const errors: string[] = [];
  tools.on('ServiceWorker.workerErrorReported', ({ errorMessage }) => {
    errors.push(errorMessage.errorMessage);
  });
  await tools.send('ServiceWorker.enable');
  const registrationId = await registration;
  const receiver = await worker(page.context());
  await receiver.evaluate(() => {
    const scope = self as unknown as Working;
    const { prototype } = scope.ExtendableEvent;
    const { waitUntil } = prototype;
    scope.handled = new Promise((resolve) => {
      prototype.waitUntil = function (work) {
        prototype.waitUntil = waitUntil;
        waitUntil.call(this, work.finally(resolve));
      };
    });
  });
  await tools.send('ServiceWorker.deliverPushMessage', {
    origin: app.server.url,
    registrationId,
    data: JSON.stringify(message),
  });
  await receiver.evaluate(() => (self as unknown as Working).handled);
  return errors;
}

describe.skipIf(SAFARI)('the notifications', () => {
  it('arrive with the page closed, after a yes, and open what they are about', async () => {
    const page = await open(SETTINGS);
    await see(page, OFF).waitFor();
    expect(await isRegistered()).toBe(false);
    await allow(page);
    await press(page, TURN_ON);
    await see(page, OFF).waitFor({ state: 'detached' });
    expect(await isRegistered()).toBe(true);
    expect(await page.evaluate(() => (window as unknown as { asked: unknown }).asked)).toEqual({
      userVisibleOnly: true,
      applicationServerKey: web.publicKey,
    });

    const context = page.context();
    const other = await context.newPage();
    await page.close();
    const errors = await notify(other, 'Prendi la pastiglia');
    await expect
      .poll(() => shown(context))
      .toEqual([{ title: 'Prendi la pastiglia', body: 'Un minuto fa' }]);
    expect(errors).toEqual([]);

    const address = await touch(context);
    expect(await shown(context)).toEqual([]);
    await other.goto(app.server.url + address);
    await see(other, 'Nuova automazione').waitFor();
    expect(new URL(other.url()).hash).toBe('');
  });

  it('are shown by the page when it is open, and by the browser when it is behind', async () => {
    const page = await open('/');
    await allow(page);
    await page.reload();
    await expect.poll(isRegistered).toBe(true);
    await notify(page, 'Prima');
    await see(page, 'Prima').waitFor();
    expect(await shown(page.context())).toEqual([]);

    // Only a page can say that it is not seen: here all of them always are.
    await (
      await worker(page.context())
    ).evaluate(() => {
      const { prototype } = (self as unknown as { WindowClient: { prototype: object } })
        .WindowClient;
      Object.defineProperty(prototype, 'visibilityState', { value: 'hidden' });
    });
    await notify(page, 'Seconda');
    await expect.poll(async () => (await shown(page.context())).length).toBe(1);
    expect(await touch(page.context())).toBeUndefined();
    await see(page, 'Nuova automazione').waitFor();
  });

  it('are of who is signed in, and only of them', async () => {
    const page = await open('/more');
    await allow(page);
    await page.reload();
    await expect.poll(isRegistered).toBe(true);
    const context = page.context();
    const other = await context.newPage();
    await page.goto('about:blank');
    await notify(other, 'Personale');
    await expect.poll(async () => (await shown(context)).length).toBe(1);
    await page.goto(`${app.server.url}/more`);
    await press(page, 'Esci');
    await confirm(page, 'Esci');
    await see(page, 'Accedi').waitFor();
    await expect.poll(isRegistered).toBe(false);
    await expect.poll(() => shown(context)).toEqual([]);
  });

  it('go on when the server has changed its key', async () => {
    const page = await open(SETTINGS);
    await page.evaluate(() => {
      const { prototype } = PushManager;
      const subscribe = prototype.subscribe.bind(prototype);
      let old: object | null = {
        unsubscribe: () => {
          old = null;
          return Promise.resolve(true);
        },
      };
      prototype.getSubscription = () => Promise.resolve(old as PushSubscription | null);
      prototype.subscribe = (options) =>
        old ? Promise.reject(new Error('Another key')) : subscribe(options);
    });
    await see(page, OFF).waitFor();
    await allow(page);
    await press(page, TURN_ON);
    await expect.poll(isRegistered).toBe(true);
  });
});

it('sends to the home screen who uses Safari on an iPhone', async () => {
  const page = await app.open('/', user, { userAgent: IPHONE });
  // Leaving a page while it is still arriving counts as an error of the page.
  await see(page, 'Pronto').waitFor();
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'PushManager');
  });
  await page.goto(app.server.url + SETTINGS);
  await see(page, /Condividi, .* «Aggiungi alla schermata Home»/).waitFor();
  expect(await page.getByRole('button', { name: TURN_ON }).count()).toBe(0);
});
