import type { Dirent } from 'node:fs';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import type {
  ComputerRequestInput,
  ComputerRequestKind,
  ComputerRequestOutput,
} from '@jarvis/types';
import type { Bin } from './bin';
import { exists, type Folders } from './folders';
import { invalid, refused } from './problems';
import { patternOf, type SecretFiles } from './secret-files';
import {
  decodeText,
  encodeText,
  outgoing,
  toCrlf,
  toLf,
  usesCrlf,
  type TextFile,
} from './text-files';

const MAX_ENTRIES = 500;
const MAX_FILE = 20 * 1024 * 1024;
const MAX_LINE = 2_000;
const MAX_TEXT = 200_000;
const MAX_MATCHES = 200;
/** Files looked at by a search, and how long it can last. */
const MAX_SEARCHED = 20_000;
const SEARCH_MS = 20_000;
const SEARCHED_FILE = 2 * 1024 * 1024;

/** Folders full of files that nobody wrote by hand. */
const HEAVY = new Set(
  `node_modules .git .hg .svn .venv venv __pycache__ .next .nuxt .expo .gradle .idea .vs .cache .turbo
   .pytest_cache .mypy_cache .tox bower_components pods deriveddata dist build out target coverage obj`.split(
    /\s+/,
  ),
);
export const isHeavy = (name: string) => HEAVY.has(name.toLowerCase());

const byName = (one: Dirent, other: Dirent) =>
  Number(other.isDirectory()) - Number(one.isDirectory()) || one.name.localeCompare(other.name);

/** Runs where it can be interrupted: some expressions would never end. */
const SEARCH = new vm.Script(`(() => {
  const pattern = new RegExp(source, flags);
  const found = [];
  const lines = text.split('\\n');
  for (let index = 0; index < lines.length && found.length < most; index += 1) {
    if (pattern.test(lines[index].slice(0, 5000))) found.push(index);
  }
  return JSON.stringify(found);
})()`);

type Input<K extends ComputerRequestKind> = ComputerRequestInput<K>;
type Output<K extends ComputerRequestKind> = Promise<ComputerRequestOutput<K>>;

/** Reads and changes files, only inside the authorised folders. */
export class Files {
  constructor(
    private readonly folders: Folders,
    private readonly secrets: SecretFiles,
    private readonly bin: Bin,
  ) {}

  async list({ path: input, depth }: Input<'list'>): Output<'list'> {
    const { path: root } = await this.folders.resolve(input, 'read');
    const entries: Awaited<Output<'list'>>['entries'] = [];
    let more = false;
    let level = [root];
    for (let current = 1; current <= depth && level.length > 0; current += 1) {
      const next: string[] = [];
      for (const folder of level) {
        // The first one has to be readable, the others may be of somebody else.
        const items = await readdir(folder, { withFileTypes: true }).catch((error: unknown) => {
          if (folder === root) throw error;
          return [];
        });
        for (const item of items.sort(byName)) {
          if (entries.length >= MAX_ENTRIES) {
            more = true;
            break;
          }
          const full = path.join(folder, item.name);
          const info = await stat(full).catch(() => null);
          entries.push({
            path: path.relative(root, full),
            folder: item.isDirectory(),
            size: item.isDirectory() ? 0 : (info?.size ?? 0),
            modifiedAt: (info?.mtime ?? new Date(0)).toISOString(),
          });
          if (item.isDirectory() && !isHeavy(item.name)) next.push(full);
        }
      }
      level = next;
    }
    entries.sort((one, other) => one.path.localeCompare(other.path));
    return { path: root, entries, more };
  }

  async read({ path: input, from, lines }: Input<'read'>): Output<'read'> {
    const { path: file } = await this.folders.resolve(input, 'read');
    this.secrets.refuse(file);
    const { text } = await this.load(file);
    const all = outgoing(toLf(text)).split('\n');
    // The end of the last line is not one more line.
    if (all.length > 1 && all.at(-1) === '') all.pop();
    if (from > all.length) throw invalid(`${file} ha solo ${all.length} righe`);
    const shown: string[] = [];
    let length = 0;
    for (const line of all.slice(from - 1, from - 1 + lines)) {
      const cut =
        line.length > MAX_LINE
          ? `${line.slice(0, MAX_LINE)}… (riga di ${line.length} caratteri)`
          : line;
      length += cut.length + 1;
      if (length > MAX_TEXT) break;
      shown.push(cut);
    }
    return {
      path: file,
      text: shown.join('\n'),
      from,
      totalLines: all.length,
      more: from - 1 + shown.length < all.length,
    };
  }

  private async load(file: string): Promise<TextFile> {
    const info = await stat(file);
    if (info.isDirectory()) throw invalid(`${file} è una cartella`);
    if (info.size > MAX_FILE) {
      throw invalid(
        `${file} è troppo grande per leggerlo intero: usa un comando che ne filtri una parte`,
      );
    }
    const content = decodeText(await readFile(file));
    if (!content) throw invalid(`${file} non è un file di testo`);
    return content;
  }

  async search({ path: input, text, regex, files }: Input<'search'>): Output<'search'> {
    const { path: root } = await this.folders.resolve(input, 'read');
    const source = regex ? text : text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Capital letters count only for who writes them.
    const flags = text === text.toLowerCase() ? 'iu' : 'u';
    try {
      new RegExp(source, flags);
    } catch {
      throw invalid(`Espressione regolare non valida: ${text}`);
    }
    const wanted = files
      ? files
          .split(/[,;\s]+/)
          .filter(Boolean)
          .map(patternOf)
      : null;
    const matches: Awaited<Output<'search'>>['matches'] = [];
    const sandbox = vm.createContext({ source, flags, text: '', most: MAX_MATCHES });
    const deadline = Date.now() + SEARCH_MS;
    let searched = 0;
    for await (const file of this.walk(root)) {
      if (matches.length >= MAX_MATCHES || searched >= MAX_SEARCHED || Date.now() > deadline) {
        return { matches, more: true };
      }
      if (this.secrets.includes(file)) continue;
      const name = path.basename(file);
      if (wanted && !wanted.some((pattern) => pattern.test(name))) continue;
      searched += 1;
      const content = await this.searchable(file);
      if (content === null) continue;
      sandbox.text = content;
      let found: number[];
      try {
        found = JSON.parse(String(SEARCH.runInContext(sandbox, { timeout: 2_000 }))) as number[];
      } catch {
        throw invalid('Questa espressione è troppo pesante: scrivine una più semplice');
      }
      if (found.length === 0) continue;
      const lines = content.split('\n');
      for (const index of found.slice(0, MAX_MATCHES - matches.length)) {
        matches.push({
          path: path.relative(root, file) || name,
          line: index + 1,
          text: outgoing((lines[index] ?? '').trim()).slice(0, 300),
        });
      }
    }
    return { matches, more: false };
  }

  private async searchable(file: string): Promise<string | null> {
    try {
      if ((await stat(file)).size > SEARCHED_FILE) return null;
      const content = decodeText(await readFile(file));
      return content && toLf(content.text);
    } catch {
      // It has gone away in the meantime, or it belongs to somebody else.
      return null;
    }
  }

  /** The files under a folder, without following links. */
  private async *walk(root: string): AsyncGenerator<string> {
    if ((await stat(root)).isFile()) {
      yield root;
      return;
    }
    const waiting = [root];
    for (let folder = waiting.shift(); folder; folder = waiting.shift()) {
      const items = await readdir(folder, { withFileTypes: true }).catch(() => []);
      for (const item of items.sort(byName)) {
        const full = path.join(folder, item.name);
        if (item.isFile()) yield full;
        else if (item.isDirectory() && !isHeavy(item.name)) waiting.push(full);
      }
    }
  }

  async write({ path: input, text, overwrite }: Input<'write'>): Output<'write'> {
    const { path: file } = await this.folders.resolve(input, 'write');
    refuseControls(file);
    if (!(await exists(file))) {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, encodeText(newFile(file, text)), { flag: 'wx' });
      return { path: file, created: true };
    }
    this.secrets.refuse(file);
    if ((await stat(file)).isDirectory()) throw invalid(`${file} è una cartella`);
    if (!overwrite)
      throw invalid(`${file} esiste già: leggilo, poi modificalo o chiedi di sostituirlo`);
    await this.bin.copy(file);
    const before = decodeText(await readFile(file));
    const like = before ?? newFile(file, '');
    const kept = before && usesCrlf(before.text) ? toCrlf(text) : text;
    await writeFile(file, encodeText({ ...like, text: before ? kept : newFile(file, text).text }));
    return { path: file, created: false };
  }

  async edit({ path: input, edits }: Input<'edit'>): Output<'edit'> {
    const { path: file } = await this.folders.resolve(input, 'write');
    refuseControls(file);
    this.secrets.refuse(file);
    const content = await this.load(file);
    let { text } = content;
    let replaced = 0;
    for (const [index, { find, replace, all }] of edits.entries()) {
      const which = edits.length > 1 ? `Modifica ${index + 1}: il` : 'Il';
      // JARVIS writes the end of a line in one letter, also where the file has two.
      const crlf = !text.includes(find) && text.includes(toCrlf(find));
      const wanted = crlf ? toCrlf(find) : find;
      const count = text.split(wanted).length - 1;
      if (count === 0) {
        throw invalid(
          `${which} testo da cambiare non c'è in ${file}: rileggi il file e copialo com'è`,
        );
      }
      if (count > 1 && !all) {
        throw invalid(
          `${which} testo da cambiare compare ${count} volte in ${file}: aggiungi una parte di ciò che ha intorno`,
        );
      }
      const added = crlf || usesCrlf(text) ? toCrlf(replace) : replace;
      text = text.split(wanted).join(added);
      replaced += count;
    }
    await this.bin.copy(file);
    await writeFile(file, encodeText({ ...content, text }));
    return { path: file, replaced };
  }

  async delete({ paths }: Input<'delete'>): Output<'delete'> {
    const chosen: string[] = [];
    // All or nothing: the person has said yes to the whole list.
    for (const input of paths) {
      const { path: file, folder } = await this.folders.resolve(input, 'write');
      refuseControls(file);
      if (!(await exists(file))) throw invalid(`Non esiste: ${input}`);
      const { path: root } = await this.folders.contain(folder.path);
      if (file === root) throw refused(`${file} è una cartella autorizzata intera: non la elimino`);
      if (!chosen.includes(file)) chosen.push(file);
    }
    for (const file of chosen) await this.bin.take(file);
    return { deleted: chosen, bin: this.bin.root };
  }
}

/** Some files decide what other programs run, without anybody noticing. */
export function refuseControls(file: string): void {
  const parts = file.split(path.sep).map((part) => part.toLowerCase());
  const inside = parts.slice(0, -1);
  const settings = inside.at(-1) === '.claude' && /^settings.*\.json$/.test(parts.at(-1) ?? '');
  if (inside.includes('.git') || settings) {
    throw refused(`${file} decide che cosa eseguono altri programmi: si cambia solo a mano`);
  }
}

/** The way a new file is written so that Windows programs read it well. */
function newFile(file: string, text: string): TextFile {
  const extension = path.extname(file).toLowerCase();
  return {
    text: ['.bat', '.cmd'].includes(extension) ? toCrlf(text) : text,
    encoding: 'utf8',
    // Without the mark Windows PowerShell takes accented letters for something else.
    mark: ['.ps1', '.psm1'].includes(extension) && /[^\0-\x7f]/.test(text),
  };
}
