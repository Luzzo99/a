import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  chromium,
  webkit,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Locator,
  type Page,
} from 'playwright';
import { afterEach, expect } from 'vitest';
import {
  Harness,
  type HarnessOptions,
  type TestUser,
} from '../../apps/backend/tests/support/harness';
import { followRecordings, giveEars, giveMicrophone, giveVoice } from '../support/voice';

export { callTool, textIn } from '../../apps/backend/tests/support/model';
export { answerOf, PASSWORD, type TestUser } from '../../apps/backend/tests/support/harness';

const WEB_DIR = fileURLToPath(new URL('../../apps/mobile/dist', import.meta.url));
/** What the pages of the failed tests looked like. */
const PICTURES = fileURLToPath(new URL('../failures', import.meta.url));

/** WebKit is what every browser of an iPhone is made of. */
export const SAFARI = process.env.BROWSER === 'webkit';

/**
 * A server whose AI belongs to another company, which has to be said and agreed to. The answers are
 * still those of the tests.
 */
export const EXTERNAL_AI: HarnessOptions = {
  env: {
    OPENAI_API_KEY: 'sk-prova',
    PRIVACY_URL: 'https://jarvis.test/informativa',
    TERMS_URL: 'https://jarvis.test/termini',
    SUPPORT_EMAIL: 'assistenza@jarvis.test',
  },
  overrides: { realtime: null, speech: null, webSearch: null },
};

export const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
export const DESKTOP = { viewport: { width: 1280, height: 800 } };

const CHROMIUM = {
  args: [
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
  ],
};

/** `channel` chooses which version of Chromium. What the pages keep stays in memory. */
export const launchBrowser = (channel?: string): Promise<Browser> =>
  SAFARI ? webkit.launch() : chromium.launch({ ...(channel ? { channel } : {}), ...CHROMIUM });

/** The browser of a person: what the pages keep goes on the disk, which is slower, and comes back in another order. */
export async function launchOwnBrowser(options: BrowserContextOptions): Promise<BrowserContext> {
  const profile = await mkdtemp(join(tmpdir(), 'jarvis-profile-'));
  const context = SAFARI
    ? await webkit.launchPersistentContext(profile, options)
    : await chromium.launchPersistentContext(profile, { ...CHROMIUM, ...options });
  context.once('close', () => void rm(profile, { recursive: true, force: true }));
  return context;
}

/** The compiled app, in a real browser, with a real server behind it. Only the AI is simulated. */
export class App {
  private problems: string[] = [];
  private pages: Page[] = [];

  private constructor(
    readonly server: Harness,
    private readonly browser: Browser,
  ) {}

  static async start({
    env,
    channel,
    ...options
  }: HarnessOptions & { channel?: string } = {}): Promise<App> {
    if (!existsSync(`${WEB_DIR}/index.html`)) {
      throw new Error('The web app is missing: pnpm --filter @jarvis/mobile build:web');
    }
    const [server, browser] = await Promise.all([
      Harness.start({ env: { WEB_DIR, ...env }, ...options }),
      launchBrowser(channel),
    ]);
    return new App(server, browser);
  }

  async close(): Promise<void> {
    await this.browser.close();
    await this.server.close();
  }

  /**
   * Opens a page of the app, already signed in when there is a user. `baseURL` is the address of the
   * server for this page, when it is not the usual one, and `voice` how fast the browser speaks, in
   * milliseconds for a word. With `recordings` the page writes down those that it plays. The browser has
   * no `ears`, unless they are asked for, and with `microphone` it hears what the test says.
   */
  async open(
    path = '/',
    user?: TestUser,
    {
      voice,
      recordings = false,
      microphone = false,
      ears = 'none',
      ...options
    }: BrowserContextOptions & {
      voice?: number;
      recordings?: boolean;
      microphone?: boolean;
      ears?: Parameters<typeof giveEars>[1];
    } = {},
  ): Promise<Page> {
    const { baseURL: origin = this.server.url } = options;
    const session = user && { name: 'jarvis-session', value: JSON.stringify(user.tokens) };
    const context = await this.browser.newContext({
      ...PHONE,
      locale: 'it-IT',
      timezoneId: 'Europe/Rome',
      ...(!SAFARI && { permissions: ['microphone'] }),
      ...options,
      storageState: {
        cookies: [],
        origins: session ? [{ origin, localStorage: [session] }] : [],
      },
    });
    if (voice !== undefined) await giveVoice(context, voice);
    if (recordings) await followRecordings(context);
    if (microphone) await giveMicrophone(context);
    await giveEars(context, ears);
    const page = await context.newPage();
    this.pages.push(page);
    page.setDefaultTimeout(15_000);
    // How fast the server is, the tests of the load say: here other browsers may keep the computer busy.
    page.setDefaultNavigationTimeout(60_000);
    const report = (problem: string) => {
      // What Safari says of a request to the server of the page when the page is left meanwhile.
      const refused = /Fetch API cannot load (\S+) due to access control checks/.exec(problem)?.[1];
      if (!refused?.startsWith(origin)) this.problems.push(`${page.url()}: ${problem}`);
    };
    // Safari does not always say where an error comes from.
    page.on('pageerror', (error) => {
      if (!error.message.includes('ResizeObserver loop')) {
        report(error.stack || `${error.name}: ${error.message}`);
      }
    });
    page.on('console', (message) => {
      const text = message.text();
      // Safari says so of every property of the page that only other browsers have.
      if (text.includes('"interactive-widget" not recognized')) return;
      // Not an error: what changed size while the page was measured is measured again at the next frame.
      if (text.includes('ResizeObserver loop')) return;
      if (message.type() === 'error') report(text);
    });
    const awaited = new Set<string>();
    page.on('request', (request) => awaited.add(request.url()));
    page.on('requestfinished', (request) => awaited.delete(request.url()));
    page.on('requestfailed', (request) => awaited.delete(request.url()));
    await page.goto(origin + path).catch((cause: unknown) => {
      const what = [...awaited].join('\n') || 'nothing any more';
      throw new Error(`${path} has not been opened. It was waiting for ${what}`, { cause });
    });
    return page;
  }

  /** The errors of the pages since the last time. A test that provokes them must take them. */
  takeProblems(): string[] {
    return this.problems.splice(0);
  }

  /** Closes the pages of a test, keeping a picture of them when it failed. */
  async leave(failed?: string): Promise<void> {
    for (const [index, page] of this.pages.splice(0).entries()) {
      if (failed) {
        const name = `${failed.replace(/[^\w]+/g, '-')}-${index + 1}.png`;
        await page.screenshot({ path: `${PICTURES}/${name}` }).catch(() => undefined);
      }
      await page.context().close();
    }
  }
}

/** What the user sees: the pages below the current one stay in the document, hidden. */
export const see = (page: Page, text: string | RegExp) =>
  page.getByText(text).filter({ visible: true }).first();
export const press = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true }).filter({ visible: true }).last().click();
/** Chooses one of several alternatives. */
export const pick = (page: Page, name: string | RegExp) =>
  page.getByRole('radio', { name, exact: true }).filter({ visible: true }).last().click();
/** Presses a button of the window that asks for a confirmation. */
export const confirm = (page: Page, name: string) =>
  page.getByRole('dialog').getByRole('button', { name, exact: true }).click();
/** What nothing covers. Under a cover the words would be lost, and Playwright would not say so. */
const reachable = (page: Page) => page.locator(':not([inert] *)');

export const type = (page: Page, label: string | RegExp, text: string) =>
  page
    .getByLabel(label, { exact: true })
    .and(reachable(page))
    .filter({ visible: true })
    .last()
    .fill(text);

/** Writes to JARVIS in the page that is open, and sends. */
export const write = async (page: Page, text: string): Promise<void> => {
  await page
    .getByPlaceholder(/^(Scrivi|Chiedi) a JARVIS$/)
    .and(reachable(page))
    .filter({ visible: true })
    .fill(text);
  await page.keyboard.press('Enter');
};

/** Whether the person sees it: Playwright would scroll to it by itself. */
export const inView = (place: Locator): Promise<boolean> =>
  place.evaluate((node) => {
    const { left, top, width, height } = node.getBoundingClientRect();
    const seen = document.elementFromPoint(left + width / 2, top + height / 2);
    return seen !== null && node.contains(seen);
  });

/** Collects the notices that appear over a page from now on, also those that do not stay. */
export async function collectNotices(page: Page): Promise<() => Promise<string[]>> {
  const seen = await page.evaluateHandle(() => {
    const texts: string[] = [];
    new MutationObserver(() => {
      for (const { textContent } of document.querySelectorAll('[role=alert]')) {
        if (textContent && !texts.includes(textContent)) texts.push(textContent);
      }
    }).observe(document.body, { childList: true, subtree: true });
    return texts;
  });
  return () => seen.jsonValue();
}

/** After every test closes its pages, which must have caused no errors. */
export function checkPages(app: () => App): void {
  afterEach(async ({ task }) => {
    await app().leave(task.result?.state === 'fail' ? task.name : undefined);
    const problems = app().takeProblems();
    app().server.model.reset();
    await app().server.idle();
    expect(problems).toEqual([]);
  });
}
