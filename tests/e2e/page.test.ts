import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { humFiles } from '@jarvis/voice-engine/testing';
import type { Browser, BrowserContext, Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { docx, pdf, png, xlsx } from '../../apps/backend/tests/support/files';
import { humSeconds } from '../../apps/backend/tests/support/voice';
import { voiceFiles } from '../../apps/page/scripts/voice-files';
import { RUNTIME } from '../../apps/page/src/server/voice-list';
import { FakeClaude, PageHost } from '../support/claude-page';
import { photoOfPhone } from '../support/photo';
import { followRecordings, giveEars, giveVoice } from '../support/voice';
import { confirm, launchBrowser, PHONE, pick, press, SAFARI, see, type, write } from './support';

/** The page that somebody tries on claude.ai: app, server and database are all inside it. */

// The browser does everything here: app, server and database. On a slow computer it takes its time.
vi.setConfig({ testTimeout: 90_000 });

const PICTURES = fileURLToPath(new URL('../failures', import.meta.url));
let host: PageHost;
let browser: Browser;
let context: BrowserContext;
let claude: FakeClaude;
let problems: string[];

beforeAll(async () => {
  [host, browser] = await Promise.all([PageHost.start(), launchBrowser()]);
});
beforeEach(async () => {
  claude = new FakeClaude();
  problems = [];
  context = await browser.newContext({ ...PHONE, locale: 'it-IT', timezoneId: 'Europe/Rome' });
  context.on('weberror', (error) => problems.push(error.error().stack ?? error.error().message));
  context.on('console', (message) => {
    const text = message.text();
    // Safari does not know yet this part of the page's declaration, and says so.
    if (text.includes('"interactive-widget" not recognized')) return;
    if (message.type() === 'error') problems.push(text);
  });
  await claude.enter(context);
});
afterEach(async ({ task }) => {
  if (task.result?.state === 'fail') {
    mkdirSync(PICTURES, { recursive: true });
    for (const [index, page] of context.pages().entries()) {
      const name = `page-${task.name.replace(/[^\w]+/g, '-')}-${index + 1}.png`;
      await page.screenshot({ path: `${PICTURES}/${name}` }).catch(() => undefined);
    }
  }
  await context.close();
  host.missing.clear();
  host.voice = voiceFiles('none', []);
  expect(problems).toEqual([]);
});
afterAll(async () => {
  await browser.close();
  await host.close();
});

async function open(): Promise<Page> {
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await page.goto(host.url);
  return page;
}
/** What JARVIS calls people, unless they want something else. */
const GREETING = /^(Buongiorno|Buon pomeriggio|Buonasera), signore$/;
/** Opens the page for the first time and says yes to Claude. */
async function begin(name = 'Luca'): Promise<Page> {
  const started = performance.now();
  const page = await open();
  await see(page, 'Come ti chiami?').waitFor({ timeout: 60_000 });
  process.stdout.write(`Page opened in ${Math.round(performance.now() - started)} ms\n`);
  await type(page, 'Il tuo nome', name);
  await press(page, 'Inizia');
  await see(page, 'Per risponderti usa Claude').waitFor();
  await press(page, 'Acconsento');
  await see(page, GREETING).waitFor();
  return page;
}
const tab = (page: Page, name: string) =>
  page.getByRole('tab', { name }).filter({ visible: true }).last().click();

describe('the page', () => {
  it('asks only for a name, answers with Claude and remembers it all', async () => {
    const page = await begin();
    claude.reply(
      { name: 'todo_create', input: { title: 'Comprare il latte' } },
      '**Fatto**, l’ho aggiunto alle cose da fare.',
    );
    await write(page, 'Segna il latte');
    await see(page, 'l’ho aggiunto alle cose da fare').waitFor();
    await see(page, 'Comando').waitFor();
    // The model that the person uses in Claude.
    expect(claude.asked[0]?.tier).toBe('inherit');
    await see(page, 'Una prova').waitFor();
    await page.close();

    const again = await open();
    await see(again, GREETING).waitFor();
    await see(again, 'Comprare il latte').waitFor();
    await see(again, 'Una prova').click();
    await see(again, 'l’ho aggiunto alle cose da fare').waitFor();
  });

  it('reads documents and runs code', async () => {
    const page = await begin();
    await tab(page, 'Altro');
    await press(page, /^Documenti/);
    for (const [name, data] of [
      ['Affitto.docx', docx(['Contratto di affitto', 'Il canone è di 700 euro al mese.'])],
      ['Bolletta.pdf', pdf('Totale da pagare 84 euro')],
      [
        'Spese.xlsx',
        xlsx({
          Casa: [
            ['Voce', 'Importo'],
            ['Totale da pagare 84 euro', 12.5],
          ],
        }),
      ],
    ] as const) {
      const chooser = page.waitForEvent('filechooser');
      await press(page, 'Carica un documento');
      await (await chooser).setFiles({ name, mimeType: '', buffer: data });
      await press(page, new RegExp(`^${name}`));
      await see(page, /700 euro al mese|Totale da pagare 84 euro/).waitFor();
      await press(page, 'Indietro');
    }
    claude.reply('Paghi **700 euro** ogni mese.');
    await press(page, /^Affitto\.docx/);
    await press(page, 'Riassumi con JARVIS');
    await see(page, 'Paghi 700 euro ogni mese.').waitFor();
    expect(JSON.stringify(claude.asked[0]?.turns)).toContain('Affitto.docx');

    claude.reply(
      { name: 'run_javascript', input: { code: '[3, 1, 2].sort().map((n) => n * 14).at(-1)' } },
      'Il risultato è 42.',
    );
    for (let steps = 0; steps < 3; steps += 1) await press(page, 'Indietro');
    await press(page, /^Agenti/);
    await press(page, /^Coding/);
    await press(page, 'Parla con questo agente');
    await write(page, 'Quanto fa?');
    await see(page, 'Il risultato è 42.').waitFor();
    expect(claude.asked.map(({ turns }) => turns.at(-1)?.content).join()).toMatch(/"result":\s*42/);
  });

  it('answers aloud by himself, and calls the person as he should', async () => {
    await giveVoice(context, 20);
    const page = await begin();
    const said = () => page.evaluate(() => window.spoken.map(({ text }) => text));
    claude.reply(
      'Tutto pronto, signore. Le ho preparato la giornata.\n\n| Ora | Che cosa |\n| - | - |\n| 9 | Dentista |',
    );
    await write(page, 'Organizzami la giornata');
    await expect
      .poll(async () => (await said()).join(' '))
      .toBe('Tutto pronto, signore. Le ho preparato la giornata.');
    await see(page, 'Dentista').waitFor();
    const [instructions] = claude.asked[0]?.turns ?? [];
    expect(instructions?.content).toContain(
      'Appellativo scelto: «signore». Usalo in ogni risposta',
    );
    expect(instructions?.content).toContain("Dai del Lei all'utente.");
    expect(instructions?.content).toContain("L'app legge la risposta ad alta voce");

    // Silence is one touch away, and is remembered.
    await press(page, 'Rispondi solo per iscritto');
    claude.reply('Di niente, signore.');
    await write(page, 'Grazie');
    await see(page, 'Di niente, signore.').waitFor();
    await page.getByRole('button', { name: 'Rispondi a voce', exact: true }).waitFor();
    expect((await said()).join(' ')).not.toContain('Di niente');
    expect(claude.asked[1]?.turns[0]?.content).not.toContain(
      "L'app legge la risposta ad alta voce",
    );
  });

  it('gets a natural voice once, and speaks with it from then on', async () => {
    const { resolve } = createRequire(import.meta.url);
    const runtime = readFileSync(resolve('onnxruntime-web/ort-wasm-simd-threaded.wasm'));
    host.voice = voiceFiles('hum', [...humFiles(), [RUNTIME, runtime]]);
    await followRecordings(context);
    const hears = (page: Page, text: string) =>
      expect
        .poll(() => page.evaluate(() => window.played.at(-1) ?? 0), { timeout: 30_000 })
        .toBeCloseTo(humSeconds(text), 1);

    const page = await begin();
    await see(page, 'Posso avere una voce più naturale').waitFor();
    await press(page, 'Scegli');
    await press(page, /^Scarica \(\d+ MB\)$/);
    await hears(page, 'Ecco la mia nuova voce, signore.');
    await pick(page, /^Voce 2/);
    await press(page, 'Ascolta Voce 7');
    await hears(page, 'Sono JARVIS, signore. Questa è la mia voce.');
    await press(page, 'Indietro');
    claude.reply('Sono le nove e un quarto, signore.');
    await write(page, 'Che ore sono?');
    await hears(page, 'Sono le nove e un quarto, signore.');
    await page.close();

    // It is still here when the page is opened again.
    host.asked.length = 0;
    const again = await open();
    await see(again, GREETING).waitFor();
    expect(await see(again, 'Posso avere una voce più naturale').count()).toBe(0);
    await press(again, 'Parla con JARVIS');
    claude.reply('Di niente, signore.');
    await again.getByRole('textbox', { name: 'Parla o scrivi a JARVIS' }).fill('Grazie');
    await press(again, 'Invia');
    await hears(again, 'Di niente, signore.');
    expect(host.asked.filter((name) => name.endsWith('.bin'))).toEqual([]);

    await press(again, 'Chiudi');
    await tab(again, 'Altro');
    await press(again, /^Voce e personalità/);
    await see(again, /^Voce 2/).waitFor();
    await press(again, 'Elimina le voci naturali');
    await confirm(again, 'Elimina');
    await again.getByRole('button', { name: /^Scarica/ }).waitFor();
  });

  it('is talked to with the microphone of the keyboard, and answers aloud', async () => {
    await giveVoice(context, 20);
    await giveEars(context, 'none');
    const page = await begin();
    await press(page, 'Parla con JARVIS');
    await see(page, /poi il microfono della tastiera/).waitFor();
    const field = page.getByRole('textbox', { name: 'Parla o scrivi a JARVIS' });
    claude.reply('A Tokyo sono le **sette**.', 'Di niente.');
    await field.fill('Che ore sono a Tokyo Jarvis');
    const said = () => page.evaluate(() => window.spoken.map(({ text }) => text));
    await expect
      .poll(said)
      .toEqual([expect.stringMatching(/^Buon.*, signore\. Mi dica\.$/), 'A Tokyo sono le sette.']);
    await see(page, 'A Tokyo sono le sette.').waitFor();
    const [instructions, question] = claude.asked[0]?.turns ?? [];
    expect(instructions?.content.includes("L'utente ti ha parlato a voce")).toBe(true);
    expect(question?.content).toContain('Che ore sono a Tokyo');
    expect(question?.content).not.toMatch(/Jarvis$/);
    await press(page, 'Chiudi');
    await see(page, 'Una prova').waitFor();

    await tab(page, 'Altro');
    await press(page, /^Voce e personalità/);
    await pick(page, /^Amichevole/);
    await press(page, 'Ascolta Automatica');
    await expect
      .poll(async () => (await said()).at(-1))
      .toBe('Sono JARVIS, signore. Questa è la mia voce.');
    await press(page, 'Indietro');
    await tab(page, 'Home');
    await press(page, 'Parla con JARVIS');
    await field.fill('Grazie');
    await press(page, 'Invia');
    await expect.poll(async () => (await said()).at(-1)).toBe('Di niente.');
    const last = claude.asked.find(({ turns }) => turns.at(-1)?.content.includes('Grazie'));
    expect(last?.turns[0]?.content.includes('Carattere: caldo')).toBe(true);
    // The same conversation goes on.
    expect(JSON.stringify(last?.turns)).toContain('Che ore sono a Tokyo');
  });

  it('is talked to without touching anything, once claude.ai has given the microphone', async () => {
    await giveVoice(context, 20);
    await giveEars(context, 'refused');
    const page = await begin();
    await press(page, 'Parla con JARVIS');
    await see(page, 'Tocchi e parli').waitFor();
    await press(page, 'Parla con JARVIS');
    await see(page, /^Qui non posso usare il microfono/).waitFor();

    // The person says yes, and claude.ai opens the page again: they are where they were.
    await giveEars(context, 'open');
    await page.goto(host.url);
    await see(page, 'Tocchi e parli').waitFor({ timeout: 60_000 });
    await press(page, 'Parla con JARVIS');
    await see(page, 'La ascolto').waitFor();
    claude.reply('A Tokyo sono le **sette**.', 'Di niente.');
    const hear = async (words: string) => {
      await expect.poll(() => page.evaluate(() => window.listens())).toBe(true);
      expect(await page.evaluate((words) => window.hear(words, true), words)).toBe(true);
    };
    const said = () => page.evaluate(() => window.spoken.map(({ text }) => text));
    await hear('che ore sono a Tokyo');
    await expect.poll(said).toEqual(['A Tokyo sono le sette.']);
    await hear('grazie');
    await expect.poll(said).toEqual(['A Tokyo sono le sette.', 'Di niente.']);
    const asked = claude.asked.filter(({ turns }) => /Tokyo/.test(turns.at(-1)?.content ?? ''));
    expect(asked[0]?.turns[0]?.content).toContain("L'utente ti ha parlato a voce");
  });

  it('looks at the photos of a conversation, also after it has been closed', async () => {
    const page = await begin();
    const photo = await photoOfPhone(page);
    let chooser = page.waitForEvent('filechooser');
    await press(page, 'Allega foto o file');
    await (
      await chooser
    ).setFiles([{ name: 'IMG_0042.JPG', mimeType: 'image/jpeg', buffer: photo }]);
    await page.getByRole('img', { name: 'IMG_0042.JPG', exact: true }).waitFor();
    claude.reply('È una bandiera blu e gialla.');
    await write(page, 'Che bandiera è?');
    await see(page, 'È una bandiera blu e gialla.').waitFor();
    const seen = { type: 'image/jpeg', width: 1200, height: 1600, exif: false };
    expect(claude.asked[0]?.photos).toEqual([seen]);
    await see(page, 'Una prova').waitFor();
    // Those who only give a title to the conversation do not need it.
    expect(claude.asked.slice(1).flatMap(({ photos }) => photos)).toEqual([]);
    await page.close();

    const again = await open();
    await see(again, 'Una prova').click();
    await press(again, 'Apri IMG_0042.jpg');
    const large = again.getByRole('dialog', { name: 'IMG_0042.jpg' });
    await large.getByRole('img', { name: 'IMG_0042.jpg' }).first().waitFor();
    await press(again, 'Chiudi');
    claude.reply('Dell’Ucraina.');
    await write(again, 'E di che paese?');
    await see(again, 'Dell’Ucraina.').waitFor();
    expect(
      claude.asked.find(({ turns }) => turns.at(-1)?.content.includes('paese'))?.photos,
    ).toEqual([seen]);

    // A photo that Claude refuses does not stop the conversation, and nothing is asked twice by itself.
    chooser = again.waitForEvent('filechooser');
    await press(again, 'Allega foto o file');
    await (await chooser).setFiles([{ name: 'altra.png', mimeType: 'image/png', buffer: png() }]);
    await again.getByRole('img', { name: 'altra.png', exact: true }).waitFor();
    const { length } = claude.asked;
    claude.reply({ error: 'image_rejected' });
    await write(again, 'E questa?');
    await see(again, /^Una foto non si può aprire/).waitFor();
    expect(claude.asked).toHaveLength(length + 1);
    claude.reply('Non riesco a vederla.');
    await press(again, 'Riprova');
    await see(again, 'Non riesco a vederla.').waitFor();
    expect(claude.asked[length + 1]?.photos).toEqual([seen]);
  });

  it('asks more agents together, and draws the numbers of a document', async () => {
    const page = await begin();
    await tab(page, 'Altro');
    await press(page, /^Documenti/);
    const chooser = page.waitForEvent('filechooser');
    await press(page, 'Carica un documento');
    const buffer = Buffer.from('Voce;Importo\nCasa;1.200,50\nSpesa;800\n');
    await (await chooser).setFiles({ name: 'spese.csv', mimeType: 'text/csv', buffer });
    await see(page, 'spese.csv').waitFor();
    await press(page, 'Indietro');

    let id = '';
    const code = 'rowsOf(documents[0]).map((row) => [row.Voce, row.Importo])';
    claude.reply({ name: 'document_list', input: {} }, ({ turns }) => {
      id = /"id":\s*"([\w-]{36})"/.exec(turns.at(-1)?.content ?? '')?.[1] ?? '';
      return [
        { name: 'agent_ask', input: { agentId: 'data', task: `Somma il documento ${id}` } },
        { name: 'agent_ask', input: { agentId: 'research', task: 'Cerca la media nazionale' } },
      ];
    });
    claude.replyTo(
      /Somma il documento/,
      () => ({ name: 'run_javascript', input: { code, documentIds: [id] } }),
      'Casa 1200,50 e spesa 800.',
    );
    claude.replyTo(/Cerca la media nazionale/, 'La media è di 2.500 euro.');
    claude.reply(
      `Meno della media.\n\n\`\`\`chart\n${JSON.stringify({
        type: 'bar',
        title: 'Le tue spese',
        unit: '€',
        labels: ['Casa', 'Spesa'],
        series: [{ name: 'Totale', values: [1200.5, 800] }],
      })}\n\`\`\``,
    );
    await tab(page, 'Home');
    await write(page, 'Confronta le mie spese con la media');
    await see(page, 'Meno della media.').waitFor();
    await page.getByRole('figure', { name: 'Le tue spese' }).waitFor();
    await see(page, /^Lavoro in più passaggi · Data Analysis · Research/).click();
    await see(page, 'Chiedo a Research: Cerca la media nazionale').waitFor();
    const said = claude.asked.flatMap(({ turns }) => turns.map(({ content }) => content)).join();
    expect(said).toContain('["Casa",1200.5]');
    expect(said).toContain('La media è di 2.500 euro.');
  });

  it('searches the web with Claude, compares the prices and keeps what it found', async () => {
    const page = await begin();
    const [shop, rival] = ['https://negozio.example/cuffie', 'https://rivale.example/cuffie'];
    claude.found = {
      text: 'Costano 89,90 € da Negozio, con 4,99 € di spedizione, e 92 € da Rivale.',
      sources: [
        { url: shop, title: 'Cuffie X nere' },
        { url: rival, title: 'Cuffie X in offerta' },
      ],
    };
    const offers = {
      product: 'Cuffie X',
      currency: 'EUR',
      offers: [
        { shop: 'Negozio', price: 89.9, shipping: 4.99, url: shop },
        { shop: 'Rivale', price: 92, shipping: 0, url: rival },
      ],
    };
    claude.reply(
      { name: 'web_search', input: { query: 'prezzo cuffie X' } },
      `Conviene Rivale.\n\n\`\`\`offers\n${JSON.stringify(offers)}\n\`\`\``,
    );
    await write(page, 'Dove costano meno le cuffie X?');
    // The words of a search leave the page: the first time JARVIS asks for it.
    await press(page, 'Approva');
    const compared = page.getByRole('figure', { name: 'Cuffie X' });
    await compared.getByRole('link', { name: /^Rivale\s*Il più basso\s*92,00/ }).waitFor();
    await page.getByRole('link', { name: /rivale\.example\s*Cuffie X in offerta/ }).waitFor();
    const searches = claude.asked.filter(({ webSearch }) => webSearch);
    // Nothing of the conversation goes with them.
    expect(searches.map(({ turns }) => turns.slice(1))).toEqual([
      [{ role: 'user', content: expect.stringContaining('prezzo cuffie X') }],
    ]);
    await press(page, 'Salva nei documenti');
    await page.getByRole('alert').filter({ hasText: 'Salvata nei documenti' }).click();
    await see(page, 'Spedizione').waitFor();
    await see(page, 'gratuita').waitFor();
    await page.close();

    const again = await open();
    await tab(again, 'Altro');
    await press(again, /^Ricerche/);
    await press(again, /^prezzo cuffie X/);
    await see(again, /^Costano 89,90 € da Negozio/).waitFor();
    await see(again, 'Cuffie X nere').waitFor();
  });

  it('keeps the agenda and the notes', async () => {
    const page = await begin();
    // Always tomorrow, also for who tries it a minute before midnight.
    const day = new Date(Date.now() + 86_400_000).toLocaleDateString('en-CA', {
      timeZone: 'Europe/Rome',
    });
    claude.reply(
      {
        name: 'appointment_create',
        input: {
          title: 'Visita dal medico',
          start: `${day}T09:00`,
          end: `${day}T09:30`,
        },
      },
      { name: 'note_create', input: { text: 'Domande per il medico\nLa schiena' } },
      'Segnato, con gli appunti per la visita.',
    );
    await write(page, 'Domani alle 9 ho il medico, gli devo chiedere della schiena');
    await see(page, 'Segnato, con gli appunti per la visita.').waitFor();
    await press(page, 'Indietro');
    await tab(page, 'Altro');
    await press(page, 'Note');
    await see(page, 'Domande per il medico').waitFor();
    await press(page, 'Indietro');
    await press(page, 'Agenda');
    await page.getByRole('radio', { name: /, 1 cosa in agenda$/ }).click();
    await press(page, /Visita dal medico/);
    await type(page, 'Dove (facoltativo)', 'Via Verdi 4');
    await press(page, 'Salva');
    await see(page, 'Via Verdi 4').waitFor();
    // Nothing of this has asked Claude again.
    const { length } = claude.asked;
    await page.close();

    const again = await open();
    await see(again, 'Agenda di oggi').waitFor();
    await see(again, 'Visita dal medico').waitFor();
    expect(claude.asked).toHaveLength(length);
  });

  it('carries on a goal, and rings a reminder while it is open', async () => {
    const page = await begin();
    const soon = new Date(Date.now() + 4_000).toISOString();
    claude.json('steps', () => ({
      steps: [
        {
          key: 'menu',
          title: 'Scegliere il menu',
          agentId: 'personal',
          instructions: 'Proponi un menu',
          dependsOn: [],
          successCriteria: 'Il menu è completo',
        },
      ],
    }));
    claude.json('passed', () => ({ passed: true, issues: [] }));
    claude.reply(
      {
        name: 'reminder_create',
        input: { title: 'Forno', message: 'Spegni il forno', at: soon },
      },
      'Te lo ricordo.',
    );
    await write(page, 'Ricordami il forno');
    await see(page, 'Te lo ricordo.').waitFor();
    await press(page, 'Indietro');
    await tab(page, 'Attività');
    await press(page, 'Nuovo obiettivo');
    await type(page, 'Cosa vuoi ottenere', 'Organizza una cena');
    claude.reply('Ecco la **cena**: lasagne e tiramisù');
    await press(page, 'Affida a JARVIS');
    await see(page, /^Completato$/).waitFor();
    await see(page, 'Ecco la cena: lasagne e tiramisù').waitFor();
    await see(page, 'Spegni il forno').waitFor({ timeout: 30_000 });
  });

  it('learns from a correction, and takes up again a goal that has stopped', async () => {
    const page = await begin();
    claude.reply('Serve una tazza di farina.');
    await write(page, 'Come si fanno le crêpes?');
    await see(page, 'Serve una tazza di farina.').waitFor();
    await press(page, 'Correggi');
    await press(page, 'C’è un errore');
    claude.reply(
      { name: 'memory_save', input: { content: 'Nelle ricette usa i grammi', kind: 'lesson' } },
      'Servono 125 g di farina.',
    );
    await confirm(page, 'Correggi');
    await see(page, 'Servono 125 g di farina.').waitFor();
    await see(page, 'Correzione: risposta sbagliata').waitFor();
    await press(page, 'Indietro');

    await tab(page, 'Attività');
    await press(page, 'Nuovo obiettivo');
    await type(page, 'Cosa vuoi ottenere', 'Organizza una cena');
    claude.json('steps', () => ({ steps: [] }));
    await press(page, 'Affida a JARVIS');
    await see(page, /^Non riuscito$/).waitFor();
    await page.close();

    // It is all still there the next time, and nothing asks Claude by itself.
    const asked = claude.asked.length;
    const again = await open();
    await see(again, 'Riprendiamo «Organizza una cena»?').waitFor({ timeout: 60_000 });
    expect(claude.asked).toHaveLength(asked);
    claude.json('steps', () => ({
      steps: [
        {
          key: 'menu',
          title: 'Scegliere il menu',
          agentId: 'personal',
          instructions: 'Proponi un menu',
          dependsOn: [],
          successCriteria: 'Il menu è completo',
        },
      ],
    }));
    claude.json('passed', () => ({ passed: true, issues: [] }));
    claude.reply('Lasagne e tiramisù');
    await press(again, "Vedi l'obiettivo");
    await press(again, 'Riprendi da dove si è fermato');
    await see(again, /^Completato$/).waitFor();
    await see(again, 'Lasagne e tiramisù').waitFor();
    // What was learnt in a chat counts in all that JARVIS does.
    const work = claude.asked.find(({ turns }) => turns[1]?.content.includes('Proponi un menu'));
    expect(work?.turns[0]?.content).toContain('Nelle ricette usa i grammi');
  });

  it('is locked with one touch, and then can only answer', async () => {
    const page = await begin();
    await tab(page, 'Altro');
    await press(page, 'Sicurezza');
    // Here there are no passwords to change, nor other devices.
    await see(page, 'Che cosa può fare JARVIS').waitFor();
    expect(await page.getByText('Chi può entrare').count()).toBe(0);
    await press(page, 'Blocca JARVIS');
    await see(page, 'Bloccato adesso').waitFor();
    await page.close();

    const again = await open();
    await see(again, /^Bloccato$/)
      .first()
      .waitFor();
    // A tool that Claude names all the same does not run.
    const add = { name: 'todo_create', input: { title: 'Comprare il pane' } };
    claude.reply(add, 'Non posso: mi ha bloccato.');
    await write(again, 'Aggiungi il pane');
    await see(again, 'Non posso: mi ha bloccato.').waitFor();
    const [asked, told] = claude.asked;
    expect(asked?.turns[0]?.content).toContain("L'utente ti ha bloccato");
    expect(told?.turns.at(-1)?.content).toContain('Errore');

    await press(again, 'Sblocca');
    await confirm(again, 'Sblocca');
    await expect.poll(() => again.getByText('JARVIS è bloccato: parla e legge').count()).toBe(0);
    claude.reply(add, 'Aggiunto.');
    await write(again, 'E ora?');
    await see(again, 'Aggiunto.').waitFor();
    await press(again, 'Indietro');
    // Once: what was asked before has not been done, neither then nor later.
    const added = again.getByText('Comprare il pane', { exact: true }).filter({ visible: true });
    await added.first().waitFor();
    expect(await added.count()).toBe(1);
  });

  it('saves the data in a file, and starts again from nothing', async () => {
    const page = await begin();
    claude.reply('Ciao Luca!');
    await write(page, 'Ciao, sono qui');
    await see(page, 'Ciao Luca!').waitFor();
    await press(page, 'Indietro');
    await tab(page, 'Altro');
    await press(page, /^(Dati e privacy|Privacy)/);
    await press(page, /^Scarica i tuoi dati/);
    await expect.poll(() => claude.saved.length).toBe(1);
    expect(claude.saved[0]?.filename).toBe('jarvis-dati.json');
    expect(claude.saved[0]?.text).toContain('Ciao, sono qui');

    await press(page, /^Ricomincia da capo/);
    await confirm(page, 'Ricomincia da capo');
    await type(page, 'Il tuo nome', 'Sara');
    await tab(page, 'Per nome');
    await press(page, 'Inizia');
    await press(page, 'Acconsento');
    await see(page, /^Buon.*, Sara$/).waitFor();
    await tab(page, 'Chat');
    await see(page, 'Le conversazioni con JARVIS compariranno qui').waitFor();
  });

  it('tells how to have JARVIS on a PC, which cannot be reached from here', async () => {
    const page = await begin();
    await tab(page, 'Altro');
    await press(page, 'Computer');
    await see(page, 'JARVIS sul tuo PC con Windows').waitFor();
    await see(
      page,
      /^irm https:\/\/raw\.githubusercontent\.com\/.+\/install\.ps1 \| iex$/,
    ).waitFor();
    await press(page, 'Copia');
    await see(page, 'Copiato').waitFor();
    await press(page, 'Indietro');
    await see(page, 'Agenda').waitFor();
  });

  it('says why Claude does not answer, and asks again only when told to', async () => {
    const page = await begin();
    claude.reply({ error: 'not_granted' });
    await write(page, 'Ciao');
    await see(page, /permesso/).waitFor();
    await page.waitForTimeout(3_000);
    expect(claude.asked).toHaveLength(1);
    claude.reply({ error: 'rate_limited', reason: 'usage_limit' });
    await press(page, 'Riprova');
    await see(page, /previsto dal tuo piano/).waitFor();
    claude.reply('Eccomi.');
    await press(page, 'Riprova');
    await see(page, 'Eccomi.').waitFor();
  });
});

describe('when something is in the way', () => {
  it('a second window waits for the first one', async () => {
    const page = await begin();
    const second = await open();
    await see(second, /aperto in un’altra finestra/).waitFor();
    await page.close();
    await see(second, GREETING).waitFor();
  });

  it('a browser that keeps nothing says so, and works all the same', async () => {
    await context.addInitScript(() => {
      const refuse = () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      };
      for (const name of ['localStorage', 'indexedDB']) {
        Object.defineProperty(window, name, { get: refuse, configurable: true });
      }
    });
    const page = await open();
    await see(page, /non permette di conservare i dati/).waitFor();
    await press(page, 'Continua');
    await type(page, 'Il tuo nome', 'Luca');
    await press(page, 'Inizia');
    await press(page, 'Acconsento');
    claude.reply('Ciao Luca!');
    await write(page, 'Ciao');
    await see(page, 'Ciao Luca!').waitFor();
  });

  // Only Chrome can pretend that the disk is full.
  it.skipIf(SAFARI)('a browser without space says so, and goes on', async () => {
    const page = await context.newPage();
    const devtools = await context.newCDPSession(page);
    const { origin } = new URL(host.url);
    await devtools.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: 1_000_000 });
    await page.goto(host.url);
    await see(page, /non riesce più a salvare/).waitFor();
    await press(page, 'Continua');
    await page.getByText(/non riesce più a salvare/).waitFor({ state: 'detached' });
    await type(page, 'Il tuo nome', 'Luca');
    await press(page, 'Inizia');
    await press(page, 'Acconsento');
    claude.reply('Ciao Luca!');
    await write(page, 'Ciao');
    await see(page, 'Ciao Luca!').waitFor();
  });

  it('a file that does not arrive can be asked for again', async () => {
    host.missing.add('server/postgres.wasm');
    const page = await open();
    await see(page, /non è riuscito ad aprirsi/).waitFor();
    problems = [];
    await press(page, 'Riprova');
    await see(page, /non è riuscito ad aprirsi/).waitFor();
    problems = [];
    host.missing.clear();
    await press(page, 'Riprova');
    await type(page, 'Il tuo nome', 'Luca');
    await press(page, 'Inizia');
    await press(page, 'Acconsento');
    await see(page, GREETING).waitFor();
  });
});
