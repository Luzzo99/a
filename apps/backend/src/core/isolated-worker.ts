/**
 * Runs in a worker thread that is created for one task and then thrown away. It handles input that
 * may be hostile (files, web pages, code written by the model), so it has no environment variables,
 * a memory limit, and the parent kills it when it takes too long.
 *
 * Node loads this file directly, also as TypeScript: it can import packages but not other files.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { inflateRawSync } from 'node:zlib';

export interface ScriptDocument {
  name: string;
  text: string;
}

export type IsolatedTask =
  | {
      type: 'extract';
      format: 'pdf' | 'docx' | 'xlsx' | 'html';
      data: Uint8Array;
      baseUrl?: string;
    }
  | { type: 'javascript'; code: string; timeoutMs: number; documents: ScriptDocument[] };

export interface ExtractedText {
  title: string | null;
  text: string;
}

export interface ScriptResult {
  ok: boolean;
  value: unknown;
  error: string | null;
  logs: string[];
}

export type IsolatedReply =
  { ok: true; value: ExtractedText | ScriptResult } | { ok: false; message: string };

const MAX_UNZIPPED = 100_000_000;
const MAX_LOGS = 200;

// HTML --------------------------------------------------------------------------------------------

/** Never part of the content, or repeated on every page of a site. */
const SKIPPED = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'svg',
  'canvas',
  'iframe',
  'object',
  'nav',
  'footer',
  'aside',
  'button',
  'select',
  'textarea',
]);

const BLOCKS = new Set([
  'address',
  'article',
  'blockquote',
  'dd',
  'div',
  'dl',
  'dt',
  'figcaption',
  'figure',
  'form',
  'header',
  'hr',
  'main',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'tr',
  'ul',
]);

const HEAD_ELEMENTS = new Set(['title', 'base', 'link', 'meta']);

function isHidden(attributes: Record<string, string>): boolean {
  return (
    'hidden' in attributes ||
    attributes['aria-hidden'] === 'true' ||
    /display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?![.\d])/i.test(
      attributes.style ?? '',
    )
  );
}

function resolveLink(href: string | undefined, baseUrl: string | undefined): string | null {
  if (!href || !baseUrl) return null;
  try {
    const url = new URL(href, baseUrl);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Readable text with Markdown headings, lists and links. What a person cannot see is left out. */
async function htmlToText(html: string, baseUrl?: string): Promise<ExtractedText> {
  const { Parser } = await import('htmlparser2');
  const out: string[] = [];
  const links: { url: string; start: number }[] = [];
  let title = '';
  let inTitle = false;
  let inHead = false;
  let skipDepth = 0;
  let preDepth = 0;

  const parser = new Parser(
    {
      onopentag(name, attributes) {
        if (skipDepth > 0 || SKIPPED.has(name) || isHidden(attributes)) {
          skipDepth += 1;
          return;
        }
        // The tags of head and body can be left out: any other element means that the head is over.
        inHead = name === 'head' || (inHead && HEAD_ELEMENTS.has(name));
        if (name === 'title' && !title) inTitle = true;
        else if (name === 'br') out.push('\n');
        else if (/^h[1-6]$/.test(name)) out.push('\n\n', '#'.repeat(Number(name[1])), ' ');
        else if (name === 'li') out.push('\n- ');
        else if (name === 'td' || name === 'th') out.push(' | ');
        else if (BLOCKS.has(name)) out.push('\n\n');
        if (name === 'pre') preDepth += 1;
        if (name === 'a') {
          links.push({ url: resolveLink(attributes.href, baseUrl) ?? '', start: out.length });
        }
      },
      ontext(text) {
        if (inTitle) title += text;
        if (inTitle || inHead || skipDepth > 0) return;
        out.push(preDepth > 0 ? text : text.replace(/\s+/g, ' '));
      },
      onclosetag(name) {
        if (skipDepth > 0) {
          skipDepth -= 1;
          return;
        }
        if (name === 'head') inHead = false;
        if (name === 'title') inTitle = false;
        if (name === 'pre') preDepth -= 1;
        if (name === 'a') {
          const link = links.pop();
          const label = link ? out.slice(link.start).join('').trim() : '';
          if (link?.url && label.length > 2 && !label.includes('\n')) {
            out.length = link.start;
            out.push(`[${label}](${link.url})`);
          }
        }
        if (/^h[1-6]$/.test(name) || BLOCKS.has(name)) out.push('\n\n');
      },
    },
    { decodeEntities: true },
  );
  parser.write(html);
  parser.end();

  const text = out
    .join('')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { title: title.replace(/\s+/g, ' ').trim() || null, text };
}

// Office documents ----------------------------------------------------------------------------------

/**
 * The files of an archive. A small one can expand to gigabytes, and the sizes it declares may be
 * false: every file is expanded with a hard limit on all of them together.
 */
function* unzip(data: Buffer): Generator<{ name: string; content: Buffer }> {
  let end = data.length - 22;
  while (end >= 0 && data.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error('not an archive');
  const entries = data.readUInt16LE(end + 10);
  let offset = data.readUInt32LE(end + 16);
  let left = MAX_UNZIPPED;
  for (let index = 0; index < entries; index += 1) {
    if (data.readUInt32LE(offset) !== 0x02014b50) throw new Error('damaged archive');
    const method = data.readUInt16LE(offset + 10);
    const size = data.readUInt32LE(offset + 20);
    const local = data.readUInt32LE(offset + 42);
    const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
    const compressed = data.subarray(start, start + size);
    const content =
      method === 8 && size > 0
        ? inflateRawSync(compressed, { maxOutputLength: Math.max(1, left) })
        : compressed;
    left -= content.length;
    if (left <= 0) throw new Error('archive too large');
    const nameLength = data.readUInt16LE(offset + 28);
    yield { name: data.toString('utf8', offset + 46, offset + 46 + nameLength), content };
    offset += 46 + nameLength + data.readUInt16LE(offset + 30) + data.readUInt16LE(offset + 32);
  }
}

/** Calls `open` and `close` for every element, with its name without the prefix of the namespace. */
async function readXml(
  xml: Buffer | undefined,
  open: (name: string, attributes: Record<string, string>) => void,
  close: (name: string, text: string) => void = () => undefined,
): Promise<void> {
  if (!xml) return;
  const { Parser } = await import('htmlparser2');
  const local = (name: string) => name.slice(name.indexOf(':') + 1);
  let text = '';
  const parser = new Parser(
    {
      onopentag(name, attributes) {
        text = '';
        open(local(name), attributes);
      },
      ontext(more) {
        text += more;
      },
      onclosetag(name) {
        close(local(name), text);
        text = '';
      },
    },
    { xmlMode: true, decodeEntities: true },
  );
  parser.write(xml.toString('utf8'));
  parser.end();
}

/** The formats of Excel that show a number as a date or a time. The others are written by the user. */
const DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
const DAY_MS = 86_400_000;

/** The days from the start of 1900, as Excel counts them, in the form that nobody can misread. */
function excelDate(days: number, from1904: boolean): string {
  const date = new Date(
    Math.round(days * 86_400) * 1_000 + (from1904 ? -24_107 : -25_569) * DAY_MS,
  );
  if (Number.isNaN(date.getTime())) return String(days);
  const [day = '', time = ''] = date.toISOString().split('T');
  if (days < 1) return time.slice(0, 5);
  return Number.isInteger(days) ? day : `${day} ${time.slice(0, 5)}`;
}

/** The sheets one after the other, each with its name and its rows as comma-separated values. */
async function readWorkbook(data: Buffer): Promise<string> {
  const files = new Map<string, Buffer>();
  for (const { name, content } of unzip(data)) {
    if (/^xl\/(workbook|styles|sharedStrings)\.xml$|^xl\/_rels\/|^xl\/worksheets\//.test(name)) {
      files.set(name, content);
    }
  }

  const strings: string[] = [];
  let current = '';
  let phonetic = false;
  await readXml(
    files.get('xl/sharedStrings.xml'),
    (name) => {
      if (name === 'si') current = '';
      if (name === 'rPh') phonetic = true;
    },
    (name, text) => {
      if (name === 't' && !phonetic) current += text;
      if (name === 'rPh') phonetic = false;
      if (name === 'si') strings.push(current);
    },
  );

  const custom = new Set<number>();
  const dateStyles: boolean[] = [];
  let inCells = false;
  await readXml(
    files.get('xl/styles.xml'),
    (name, attributes) => {
      const id = Number(attributes.numFmtId);
      // What is in quotes or in brackets is text, or a colour: it does not make a date.
      const code = (attributes.formatCode ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
      if (name === 'numFmt' && /[dmyhs]/i.test(code)) custom.add(id);
      if (name === 'cellXfs') inCells = true;
      if (name === 'xf' && inCells) dateStyles.push(DATE_FORMATS.has(id) || custom.has(id));
    },
    (name) => {
      if (name === 'cellXfs') inCells = false;
    },
  );

  const targets = new Map<string, string>();
  await readXml(files.get('xl/_rels/workbook.xml.rels'), (name, { Id, Target = '' }) => {
    if (name === 'Relationship' && Id) {
      targets.set(Id, Target.startsWith('/') ? Target.slice(1) : `xl/${Target}`);
    }
  });
  const sheets: { name: string; path: string }[] = [];
  let from1904 = false;
  await readXml(files.get('xl/workbook.xml'), (name, attributes) => {
    if (name === 'workbookPr') from1904 = /^(1|true)$/.test(attributes.date1904 ?? '');
    if (name !== 'sheet' || (attributes.state ?? 'visible') !== 'visible') return;
    const id = Object.entries(attributes).find(([key]) => key.endsWith(':id'))?.[1] ?? '';
    sheets.push({ name: attributes.name ?? '', path: targets.get(id) ?? '' });
  });

  const out: string[] = [];
  for (const sheet of sheets) {
    const rows: string[] = [];
    let row: string[] = [];
    let cell: Record<string, string> = {};
    let value = '';
    await readXml(
      files.get(sheet.path),
      (name, attributes) => {
        if (name === 'row') row = [];
        if (name === 'c') {
          cell = attributes;
          value = '';
        }
      },
      (name, text) => {
        if (name === 'v' || name === 't') value += text;
        if (name === 'c' && value !== '') {
          const letters = /^[A-Z]+/.exec(cell.r ?? '')?.[0];
          const column = letters
            ? [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1
            : row.length;
          if (column >= 16_384) return;
          while (row.length < column) row.push('');
          row[column] = cellText(value, cell, strings, dateStyles, from1904);
        }
        if (name === 'row' && row.some(Boolean)) rows.push(row.map(csvField).join(','));
      },
    );
    if (rows.length > 0) out.push(`# Foglio: ${sheet.name}\n${rows.join('\n')}`);
  }
  return out.join('\n\n');
}

function cellText(
  value: string,
  { t: type = 'n', s: style }: Record<string, string>,
  strings: readonly string[],
  dateStyles: readonly boolean[],
  from1904: boolean,
): string {
  if (type === 's') return strings[Number(value)] ?? '';
  if (type === 'b') return value === '1' ? 'vero' : 'falso';
  const number = Number(value);
  if (type !== 'n' || Number.isNaN(number)) return value;
  return dateStyles[Number(style)] ? excelDate(number, from1904) : String(number);
}

const csvField = (text = '') => (/[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

async function extract(task: Extract<IsolatedTask, { type: 'extract' }>): Promise<ExtractedText> {
  const buffer = Buffer.from(task.data.buffer, task.data.byteOffset, task.data.byteLength);
  if (task.format === 'html') return htmlToText(buffer.toString('utf8'), task.baseUrl);
  if (task.format === 'xlsx') return { title: null, text: await readWorkbook(buffer) };
  if (task.format === 'docx') {
    // The library opens the archive by itself: this makes sure that it can.
    for (const file of unzip(buffer)) void file;
    const { default: mammoth } = await import('mammoth');
    const { value } = await mammoth.convertToHtml(
      { buffer },
      { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) },
    );
    return { ...(await htmlToText(value)), title: null };
  }
  const { extractText, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(task.data), { verbosity: 0 });
  const { text } = await extractText(pdf, { mergePages: false });
  return {
    title: null,
    text: text
      .map((page) => page.trim())
      .join('\n\n')
      .trim(),
  };
}

// JavaScript ------------------------------------------------------------------------------------------

/**
 * What the code finds ready: the texts of the documents, and how to read a table inside one. Written
 * here in the language of the engine, which does not know that of this file. Properties and not
 * constants, so that the code may use the same names for something of its own.
 */
const PRELUDE = String.raw`
globalThis.documents = JSON.parse(input);
delete globalThis.input;
globalThis.rowsOf = (() => {
  const cells = (text) => {
    const first = text.slice(0, 20000).split('\n', 5).join('\n').replace(/"[^"]*"/g, '');
    const separator = [';', '\t', ',', '|']
      .map((sign) => [first.split(sign).length, sign])
      .sort((a, b) => b[0] - a[0])[0][1];
    const rows = [];
    let row = [], cell = '', quoted = false;
    const endCell = () => { row.push(cell.trim()); cell = ''; };
    const endRow = () => { endCell(); if (row.some(Boolean)) rows.push(row); row = []; };
    for (let i = 0; i < text.length; i += 1) {
      const sign = text[i];
      if (quoted) {
        if (sign !== '"') cell += sign;
        else if (text[i + 1] === '"') { cell += '"'; i += 1; }
        else quoted = false;
      } else if (sign === '"' && cell.trim() === '') { quoted = true; cell = ''; }
      else if (sign === separator) endCell();
      else if (sign === '\n') endRow();
      else if (sign !== '\r') cell += sign;
    }
    if (cell || row.length > 0) endRow();
    return rows;
  };
  const bare = (text) => text.replace(/^[€$£]\s*|\s*[€$£%]$/g, '').replace(/^-\s+/, '-');
  const italian = /^-?(\d{1,3}(\.\d{3})+|\d+),\d+$/;
  const thousands = /^-?\d{1,3}(\.\d{3})+$/;
  const plain = /^-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/;
  /** How to read the numbers of a column, or null when it holds something else: codes, names, dates. */
  const reader = (values) => {
    const texts = values.filter(Boolean).map(bare);
    if (texts.length === 0 || texts.some((text) => /^-?0\d/.test(text))) return null;
    if (
      texts.some((text) => italian.test(text)) &&
      texts.every((text) => italian.test(text) || thousands.test(text) || /^-?\d+$/.test(text))
    ) {
      return (text) => Number(bare(text).replace(/\./g, '').replace(',', '.'));
    }
    return texts.every((text) => plain.test(text))
      ? (text) => Number(bare(text).replace(/,/g, ''))
      : null;
  };
  return (document, sheet) => {
    let text = typeof document === 'string' ? document : document.text;
    const sheets = text.split(/^# Foglio: /m).slice(1).map((part) => {
      const end = part.indexOf('\n');
      return { name: part.slice(0, end), text: part.slice(end + 1) };
    });
    if (sheets.length > 0) {
      const found = sheet === undefined ? sheets[0] : sheets.find(({ name }) => name === sheet);
      if (!found) throw new Error('Fogli presenti: ' + sheets.map(({ name }) => name).join(', '));
      text = found.text;
    }
    const [head = [], ...rows] = cells(text);
    const names = head.map((name, index) => {
      if (!name) return 'colonna ' + (index + 1);
      return head.indexOf(name) === index ? name : name + ' ' + (index + 1);
    });
    const readers = names.map((_, index) => reader(rows.map((row) => row[index] || '')));
    return rows.map((row) => Object.fromEntries(names.map((name, index) => {
      const value = row[index] || '';
      return [name, value === '' ? null : readers[index] ? readers[index](value) : value];
    })));
  };
})();
`;

/** A JavaScript engine compiled to WebAssembly: the code sees no file, network or Node API. */
async function runScript(
  code: string,
  timeoutMs: number,
  documents: readonly ScriptDocument[],
): Promise<ScriptResult> {
  const { getQuickJS } = await import('quickjs-emscripten');
  const runtime = (await getQuickJS()).newRuntime();
  runtime.setMemoryLimit(64 * 1024 * 1024);
  runtime.setMaxStackSize(512 * 1024);
  const deadline = Date.now() + timeoutMs;
  runtime.setInterruptHandler(() => Date.now() > deadline);

  const vm = runtime.newContext();
  const logs: string[] = [];
  const print = vm.newFunction('print', (...args) => {
    if (logs.length >= MAX_LOGS) return;
    const text = args
      .map((arg) => {
        const value: unknown = vm.dump(arg);
        return typeof value === 'string' ? value : JSON.stringify(value);
      })
      .join(' ');
    logs.push(text.slice(0, 2_000));
  });
  const console = vm.newObject();
  for (const name of ['log', 'info', 'warn', 'error', 'debug']) vm.setProp(console, name, print);
  vm.setProp(vm.global, 'console', console);

  const describe = (error: unknown): string => {
    if (Date.now() > deadline) return `Tempo scaduto dopo ${timeoutMs / 1000} secondi`;
    const { name, message } = (error ?? {}) as { name?: string; message?: string };
    return message ? `${name ?? 'Error'}: ${message}` : JSON.stringify(error);
  };

  vm.setProp(vm.global, 'input', vm.newString(JSON.stringify(documents)));
  const prepared = vm.evalCode(PRELUDE, 'prelude.js');
  if (prepared.error) throw new Error(describe(vm.dump(prepared.error)));

  const evaluated = vm.evalCode(code, 'script.js');
  if (evaluated.error) {
    return { ok: false, value: null, error: describe(vm.dump(evaluated.error)), logs };
  }
  runtime.executePendingJobs();
  const state = vm.getPromiseState(evaluated.value);
  if (state.type === 'pending') {
    return { ok: false, value: null, error: 'La promessa non si è mai risolta', logs };
  }
  if (state.type === 'rejected') {
    return { ok: false, value: null, error: describe(vm.dump(state.error)), logs };
  }
  const value: unknown = vm.dump(state.value);
  return { ok: true, value: value === undefined ? null : value, error: null, logs };
}

// Everything is released by ending the thread.
const task = workerData as IsolatedTask;
const work: Promise<ExtractedText | ScriptResult> =
  task.type === 'extract' ? extract(task) : runScript(task.code, task.timeoutMs, task.documents);
work.then(
  (value) => parentPort?.postMessage({ ok: true, value } satisfies IsolatedReply),
  (error: unknown) =>
    parentPort?.postMessage({
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    } satisfies IsolatedReply),
);
