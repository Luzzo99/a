import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mapLimit } from '@jarvis/shared';
import { API } from '@jarvis/types';
import type { AxeResults } from 'axe-core';
import type { Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeComputer, PROFILE } from '../../apps/backend/tests/support/computer';
import { png } from '../../apps/backend/tests/support/files';
import { FakeEarsHome, FakeVoiceHome } from '../../apps/backend/tests/support/voice';
import {
  answerOf,
  App,
  callTool,
  checkPages,
  DESKTOP,
  EXTERNAL_AI,
  PHONE,
  type TestUser,
} from './support';

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const ROUTES = fileURLToPath(new URL('../../apps/mobile/app', import.meta.url));

let app: App;
let user: TestUser;
let msi: FakeComputer;
/** What stands for the variable parts of the addresses. */
const examples: Record<string, string[]> = {};
/** Two pages that the web finds, whatever is asked. */
const FOUND = [
  { title: 'Bonus mobili: chi ne ha diritto', url: 'https://www.agenziaentrate.gov.it/bonus' },
  { title: 'Lampada da terra in ottone', url: 'https://negozio.example/lampada' },
];
beforeAll(async () => {
  const webSearch = {
    search: async () => ({
      answer: 'La lampada costa 1.249,90 € e la spedizione 12 €.',
      results: FOUND.map((page) => ({ ...page, snippet: '' })),
      usage: { inputTokens: 1, cachedInputTokens: 0, outputTokens: 1 },
    }),
  };
  app = await App.start({
    ...EXTERNAL_AI,
    overrides: {
      ...EXTERNAL_AI.overrides,
      webSearch,
      voiceHome: new FakeVoiceHome(true),
      earsHome: new FakeEarsHome(true),
      computerWait: { patienceMs: { chat: 500 } },
    },
  });
  user = await app.server.signUp({ displayName: 'Anna' });
  await app.server.container.permissions.grant(user.user.id, ['web:read']);
  await fill();
});
checkPages(() => app);
afterAll(async () => {
  await msi.disconnect();
  await app.close();
});

/** Two computers, and on one of them a task of each kind: finished, not succeeded and going on. */
async function fillComputers(): Promise<{ computers: string[]; tasks: string[] }> {
  const { server } = app;
  msi = await FakeComputer.link(server, user);
  await msi.connect();
  const off = await FakeComputer.link(server, user, {
    name: 'Il portatile che uso quando sono in viaggio',
    profile: {
      ...PROFILE,
      account: 'anna',
      isolated: false,
      folders: [],
      programs: { ...PROFILE.programs, claudeReady: false },
    },
  });
  msi.onTask = (id) =>
    void msi.finish(id, {
      text: 'Il totale ora **conta anche lo sconto**: le 12 prove passano.',
      changes: Array.from({ length: 14 }, (_, index) => ({
        path: `src/componenti/carrello/riepilogo/riga-${index}-del-totale.tsx`,
        change: (['modified', 'added', 'deleted'] as const)[index % 3] ?? 'added',
        added: 120,
        removed: index,
      })),
      undoable: true,
      refused: ['git push: l’invio non è permesso su questo computer'],
    });
  const code = { project: 'negozio', instructions: 'Correggi il totale del carrello' };
  await server.use(user, 'computer_code', code, { approve: true });
  msi.onTask = (id) => void msi.finish(id, { exitCode: 1 }, `${'.'.repeat(200)}\n2 non riuscite`);
  const run = { folder: 'negozio', command: 'npm test' };
  await server.use(user, 'computer_run', run, { approve: true });
  msi.onTask = (id) => void msi.report(id, { output: 'Compilo\n', step: 'Leggo src/cart.ts' });
  await server.use(user, 'computer_run', { ...run, command: 'npm run build' }, { approve: true });
  const { items } = await user.api.call(API.listComputerTasks, { query: {} });
  return { computers: [msi.id, off.id], tasks: items.map(({ id }) => id) };
}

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
  // It has not been enough: JARVIS suggests writing it again.
  const lesson = await api.call(API.createMemory, {
    body: { content: 'Nelle ricette usa sempre i grammi', kind: 'lesson' },
  });
  await app.server.db.query('update memories set corrections = 3 where id = $1', [lesson.id]);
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
  const hour = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
  const appointment = await api.call(API.createAppointment, {
    body: {
      title: 'Lezione di nuoto',
      startsAt: hour(-1),
      endsAt: hour(1),
      location: 'Piscina comunale',
      repeat: 'weekly',
    },
  });
  await api.call(API.createAppointment, {
    body: { title: 'Riunione', startsAt: hour(0.5), endsAt: hour(2) },
  });
  const note = await api.call(API.createNote, {
    body: { text: 'Regali\nMarta: libro di cucina', ...inside },
  });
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
  const { conversationId, last } = await app.server.say(user, 'Come formatti una risposta?');
  model.reply('Così va meglio.');
  await api.stream(API.sendMessage, () => undefined, {
    params: { id: conversationId },
    query: { live: true },
    body: { content: '', correction: { messageId: answerOf(last).id, reason: 'tone' } },
  });
  const photo = new FormData();
  photo.append('file', new Blob([new Uint8Array(png(40, 30))], { type: 'image/png' }), 'muro.png');
  const image = await api.upload(API.uploadImage, photo, { query: {} });
  model.reply('Basta una mano di bianco.');
  await app.server.say(user, 'Che cosa serve?', conversationId, [
    { kind: 'image', id: image.id },
    { kind: 'document', id: document.id },
  ]);
  const offers = FOUND.map(({ url }, index) => ({
    shop: `Negozio di illuminazione ${index + 1}`,
    price: index ? 1249.9 : 1399,
    shipping: index ? 12 : null,
    url,
    note: 'disponibile, garanzia di due anni',
  }));
  model.reply(
    callTool('web_search', { query: 'lampada da terra in ottone prezzo' }),
    `Conviene la seconda, come dice [una pagina](https://inventato.example/).\n\n\`\`\`offers\n${JSON.stringify(
      { product: 'Lampada da terra in ottone', currency: 'EUR', offers },
    )}\n\`\`\``,
  );
  const compared = await app.server.say(user, 'Dove costa meno questa lampada?');
  const [search] = (await api.call(API.listSearches, { query: {} })).items;
  if (!search) throw new Error('The search was not kept');
  model.reply(callTool('memory_delete', { id: memory.id, content: memory.content }));
  await app.server.say(user, 'Dimentica i voli');

  model.structured('plan', () => ({ steps: [] }));
  const stopped = await api.call(API.createGoal, {
    body: { objective: 'Organizza la festa di compleanno di Marta' },
  });
  await app.server.idle();
  const { computers, tasks } = await fillComputers();

  Object.assign(examples, {
    'agents/[id]': ['new', 'research', agent.id],
    'appointments/[id]': ['new', appointment.id],
    'automations/[id]': ['new', automation.id],
    'chat/[id]': ['new', conversationId, compared.conversationId],
    'computers/[id]': computers,
    'computers/tasks/[id]': tasks,
    'documents/[id]': [document.id],
    'goals/[id]': ['new', goal.id, stopped.id],
    'memory/[id]': ['new', memory.id, lesson.id],
    'notes/[id]': ['new', note.id],
    'projects/[id]': ['new', project.id],
    'searches/[id]': [search.id],
    'settings/integrations/[provider]': [
      'google',
      'device',
      'home_assistant',
      'http_api',
      'computer',
    ],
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

/** Waits until a page shows its content, which may be some work that goes on. */
const filled = (page: Page) =>
  page.waitForFunction(() => {
    const shown = (element: Element) => element.getClientRects().length > 0;
    const { body } = document;
    const waiting = [
      ...body.querySelectorAll('[role=progressbar]:not([aria-valuenow], [aria-label="in corso"])'),
    ];
    return body.innerText.trim().length > 10 && !waiting.some(shown);
  });

/** Looks for what would stop somebody from using the page. */
async function inspect(page: Page): Promise<string[]> {
  await filled(page);
  // The pages come in with a movement, and some parts later than others: they are read when all is still.
  await page.waitForTimeout(450);
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        ({ playState, effect }) =>
          playState === 'finished' || effect?.getComputedTiming().endTime === Infinity,
      ),
  );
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
      .filter((text) => {
        if (text.scrollWidth > text.clientWidth + 1 || text.scrollHeight > text.clientHeight + 2) {
          // The beginning is enough of a message, but not of an amount or of what a button does.
          const control = text.closest<HTMLElement>(
            '[role=tab],[role=radio],[role=checkbox],[role=button]',
          );
          const isLabel =
            control && (control.role !== 'button' || control.ariaLabel === text.innerText);
          if (isLabel || /\d.*€/.test(text.innerText)) return true;
        }
        let edge = innerWidth;
        for (let around = text.parentElement; around; around = around.parentElement) {
          const { overflowX } = getComputedStyle(around);
          if (overflowX === 'visible') continue;
          // The rest is reached by scrolling.
          if (overflowX !== 'hidden' && around.scrollWidth > around.clientWidth) return false;
          edge = Math.min(edge, around.getBoundingClientRect().right);
        }
        return text.getBoundingClientRect().right > edge + 1;
      })
      .map((text) => text.innerText),
  );
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  return [
    ...violations.flatMap(({ id, nodes }) =>
      nodes.map((node) => `${id}: ${node.html.slice(0, 160)} ${node.any[0]?.message ?? ''}`),
    ),
    ...cut.map((text) => `not entirely visible: ${text}`),
    ...(overflow > 0 ? [`wider than the screen by ${overflow} pixels`] : []),
  ];
}

/** Words that are not in any English text, except for "Tue" alone, which is Tuesday. */
const ITALIAN =
  /(?<!\p{L})(il|gli|di|del|della|dei|delle|nel|nella|che|è|una|sono|hai|puoi|tuo|tua|tuoi|tue|più|questo|questa|anche|ogni|senza)(?!\p{L})/iu;

type Device = Parameters<App['open']>[2];
const check = async (paths: string[], options: Device, who?: TestUser) => {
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
  // As narrow as a page of a computer enlarged four times, which accessibility asks to serve.
  ['the narrowest phone', { ...PHONE, viewport: { width: 320, height: 568 } }],
  ['a computer', DESKTOP],
])('every page on %s', (_name, options) => {
  it('opens without errors and can be used by everybody', { timeout: 240_000 }, async () => {
    const paths = addresses();
    expect(paths.private.length).toBeGreaterThan(40);
    expect(await check(paths.private, options, user)).toEqual([]);
    expect(await check(paths.public, options)).toEqual([]);
  });
});

it('says nothing in Italian to those who use it in English', { timeout: 240_000 }, async () => {
  const reader = await app.server.signUp({ displayName: 'Anna', locale: 'en' });
  // Without what somebody else has written.
  const paths = addresses().private.filter((path) => !/[0-9a-f]{8}-/.test(path));
  expect(paths.length).toBeGreaterThan(35);
  const found = await mapLimit(paths, 4, async (path) => {
    const page = await app.open(path, reader, DESKTOP);
    page.setDefaultTimeout(15_000);
    await filled(page);
    const texts = await page.evaluate(() => [
      ...document.body.innerText.split('\n'),
      ...[...document.querySelectorAll('[aria-label], [placeholder]')].map(
        (element) =>
          element.getAttribute('aria-label') ?? element.getAttribute('placeholder') ?? '',
      ),
    ]);
    await page.context().close();
    return texts
      .filter((text) => text !== 'Tue' && ITALIAN.test(text))
      .map((text) => `${path} ${text}`);
  });
  expect(found.flat()).toEqual([]);
});
