import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mapLimit } from '@jarvis/shared';
import { API } from '@jarvis/types';
import type { AxeResults } from 'axe-core';
import type { Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { App, callTool, checkPages, DESKTOP, EXTERNAL_AI, PHONE, type TestUser } from './support';

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const ROUTES = fileURLToPath(new URL('../../apps/mobile/app', import.meta.url));

let app: App;
let user: TestUser;
/** What stands for the variable parts of the addresses. */
const examples: Record<string, string[]> = {};
beforeAll(async () => {
  app = await App.start(EXTERNAL_AI);
  user = await app.server.signUp({ displayName: 'Anna' });
  await fill();
});
checkPages(() => app);
afterAll(() => app.close());

/** An account with something on every page. */
async function fill(): Promise<void> {
  const { api } = user;
  const { model } = app.server;
  const project = await api.call(API.createProject, {
    body: { name: 'Trasloco', description: 'Casa nuova a giugno' },
  });
  const inside = { projectId: project.id };
  const dueAt = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const todo = await api.call(API.createTodo, {
    body: { title: 'Comprare le scatole', priority: 'high', dueAt, ...inside },
  });
  await api.call(API.createTodo, { body: { title: 'Chiamare Anna' } });
  const memory = await api.call(API.createMemory, {
    body: { content: 'Preferisco i voli del mattino', kind: 'preference', pinned: true },
  });
  const form = new FormData();
  form.append('file', new Blob(['Il furgone costa 200 euro'], { type: 'text/plain' }), 'nota.txt');
  const document = await api.upload(API.uploadDocument, form, { query: inside });
  const occurredOn = new Date().toISOString().slice(0, 10);
  for (const [kind, amountCents, category] of [
    ['expense', 4_250, 'spesa'],
    ['expense', 1_999, 'svago'],
    ['income', 123_456_789, 'stipendio'],
  ] as const) {
    await api.call(API.createTransaction, { body: { kind, amountCents, category, occurredOn } });
  }
  const agent = await api.call(API.createAgent, {
    body: {
      name: 'Sommelier',
      description: 'Consiglia i vini adatti ai piatti',
      instructions: 'Proponi sempre un vino italiano.',
      tools: ['memory_search'],
    },
  });
  const timezone = 'Europe/Rome';
  const { automation } = await api.call(API.createAutomation, {
    body: {
      name: 'Piante',
      trigger: { type: 'cron', expression: '0 9 * * 1', timezone },
      action: { type: 'reminder', message: 'Annaffiare le piante' },
    },
  });
  await api.call(API.runAutomation, { params: { id: automation.id } });

  model.structured('plan', () => ({
    steps: ['voli', 'programma'].map((key) => ({
      key,
      title: `Passo ${key}`,
      agentId: 'research',
      instructions: `Svolgi ${key}`,
      dependsOn: [],
      successCriteria: `${key} è completo`,
    })),
  }));
  model.structured('verification', () => ({ passed: true, issues: [] }));
  model.text(() => '## Lisbona\n\n| Giorno | Zona |\n| --- | --- |\n| 1 | Alfama |');
  model.reply('Volo alle 9', 'Alfama e Belém');
  const goal = await api.call(API.createGoal, {
    body: { objective: 'Organizza un viaggio a Lisbona' },
  });
  await app.server.idle();
  model.reply(
    '# Ecco\n\n- **Uno** e `due`\n- [un sito](https://example.com)\n\n```js\nlet a = 1;\n```\n\n> Citazione',
  );
  const { conversationId } = await app.server.say(user, 'Come formatti una risposta?');
  model.reply(callTool('memory_delete', { id: memory.id, content: memory.content }));
  await app.server.say(user, 'Dimentica i voli');

  Object.assign(examples, {
    'agents/[id]': ['new', 'research', agent.id],
    'automations/[id]': ['new', automation.id],
    'chat/[id]': ['new', conversationId],
    'documents/[id]': [document.id],
    'goals/[id]': ['new', goal.id],
    'memory/[id]': ['new', memory.id],
    'projects/[id]': ['new', project.id],
    'settings/integrations/[provider]': ['google', 'device', 'home_assistant', 'http_api'],
    'todos/[id]': ['new', todo.id],
  });
}

/** The addresses of all the pages, read from the files that make them. */
function addresses(): { private: string[]; public: string[] } {
  const all = readdirSync(ROUTES, { recursive: true, encoding: 'utf8' })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => file.endsWith('.tsx'));
  const files = all
    .map((file) => file.replace(/\.tsx$/, ''))
    // The page of Google only receives an answer and leaves.
    .filter((file) => !/(^|\/)_layout$|^oauth\//.test(file))
    .map((file) => (file === '+not-found' ? 'nothing/here' : file));
  const pages = files.flatMap((file) => {
    const path = file.replace(/(^|\/)index$/, '');
    if (!path.includes('[')) return [path];
    const values = examples[path];
    if (!values) throw new Error(`No example for ${path}`);
    return values.map((value) => path.replace(/\[\w+\]/, value));
  });
  const isPublic = (path: string) => path.startsWith('(auth)') || path === 'reset-password';
  const address = (path: string) => `/${path.replace(/\(\w+\)\/?/, '')}`;
  return {
    private: pages.filter((path) => !isPublic(path)).map(address),
    public: pages.filter(isPublic).map(address),
  };
}

/** Waits for the content, then looks for what would stop somebody from using the page. */
async function inspect(page: Page): Promise<string[]> {
  await page.waitForFunction(() => {
    const shown = (element: Element) => element.getClientRects().length > 0;
    const { body } = document;
    const waiting = [...body.querySelectorAll('[role=progressbar]:not([aria-valuenow])')];
    return body.innerText.trim().length > 10 && !waiting.some(shown);
  });
  // The pages come in with a movement: colors are read when it is over.
  await page.waitForTimeout(450);
  // The rules of the page forbid foreign scripts, but not to the tools of the browser.
  await page.evaluate(AXE);
  const { violations } = await page.evaluate(
    () =>
      (window as unknown as { axe: { run: (options: object) => Promise<AxeResults> } }).axe.run({
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      }) as Promise<Pick<AxeResults, 'violations'>>,
  );
  const cut = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[dir=auto]')]
      .filter((text) => /\d.*€/.test(text.innerText) && text.scrollWidth > text.clientWidth + 1)
      .map((text) => text.innerText),
  );
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  return [
    ...violations.flatMap(({ id, nodes }) =>
      nodes.map((node) => `${id}: ${node.html.slice(0, 160)} ${node.any[0]?.message ?? ''}`),
    ),
    ...cut.map((amount) => `amount not entirely visible: ${amount}`),
    ...(overflow > 0 ? [`wider than the screen by ${overflow} pixels`] : []),
  ];
}

const check = async (paths: string[], options: typeof PHONE | typeof DESKTOP, who?: TestUser) => {
  const found = await mapLimit(paths, 4, async (path) => {
    const page = await app.open(path, who, options);
    page.setDefaultTimeout(15_000);
    const problems = await inspect(page).catch((error: unknown) => [String(error)]);
    await page.context().close();
    return problems.map((problem) => `${path} ${problem}`);
  });
  return found.flat();
};

describe.each([
  ['a phone', PHONE],
  ['a computer', DESKTOP],
])('every page on %s', (_name, options) => {
  it('opens without errors and can be used by everybody', { timeout: 120_000 }, async () => {
    const paths = addresses();
    expect(paths.private.length).toBeGreaterThan(40);
    expect(await check(paths.private, options, user)).toEqual([]);
    expect(await check(paths.public, options)).toEqual([]);
  });
});
