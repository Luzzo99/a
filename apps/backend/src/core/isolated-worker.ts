/**
 * Runs in a worker thread that is created for one task and then thrown away. It handles input that
 * may be hostile (files, web pages, code written by the model), so it has no environment variables,
 * a memory limit, and the parent kills it when it takes too long.
 *
 * Node loads this file directly, also as TypeScript: it can import packages but not other files.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { inflateRawSync } from 'node:zlib';

export type IsolatedTask =
  | { type: 'extract'; format: 'pdf' | 'docx' | 'html'; data: Uint8Array; baseUrl?: string }
  | { type: 'javascript'; code: string; timeoutMs: number };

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
 * A small archive can expand to gigabytes. The sizes it declares may be false, so every entry is
 * really expanded once with a hard limit before the document library opens the file.
 */
function assertReasonableArchive(data: Buffer): void {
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
    left -=
      method === 8 && size > 0
        ? inflateRawSync(compressed, { maxOutputLength: Math.max(1, left) }).length
        : size;
    if (left <= 0) throw new Error('archive too large');
    offset +=
      46 +
      data.readUInt16LE(offset + 28) +
      data.readUInt16LE(offset + 30) +
      data.readUInt16LE(offset + 32);
  }
}

async function extract(task: Extract<IsolatedTask, { type: 'extract' }>): Promise<ExtractedText> {
  const buffer = Buffer.from(task.data.buffer, task.data.byteOffset, task.data.byteLength);
  if (task.format === 'html') return htmlToText(buffer.toString('utf8'), task.baseUrl);
  if (task.format === 'docx') {
    assertReasonableArchive(buffer);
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

/** A JavaScript engine compiled to WebAssembly: the code sees no file, network or Node API. */
async function runScript(code: string, timeoutMs: number): Promise<ScriptResult> {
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
  task.type === 'extract' ? extract(task) : runScript(task.code, task.timeoutMs);
work.then(
  (value) => parentPort?.postMessage({ ok: true, value } satisfies IsolatedReply),
  (error: unknown) =>
    parentPort?.postMessage({
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    } satisfies IsolatedReply),
);
