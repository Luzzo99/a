import { lstat, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { AppError } from '@jarvis/shared';
import type { ComputerFolder } from '@jarvis/types';
import { WINDOWS, type Places } from './places';
import type { Policy } from './policy';

/** Names that Windows gives to devices, whatever the folder and the extension. */
const DEVICE = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[\d¹²³])(?:\s*\..*)?$/i;

/** Refuses what a system reads in a way that a person would not expect. */
export function checkPath(input: string, windows = WINDOWS): void {
  const odd = () => new AppError('validation_error', `Percorso non valido: ${input}`);
  if (/\p{Cc}/u.test(input)) throw odd();
  if (!windows) return;
  // `\\?\C:\…` and `\\.\C:` go around every rule about names.
  if (/^[\\/]{2}[?.][\\/]/.test(input)) throw odd();
  // `C:file` depends on where the program is, and `file:other` hides a second content in a file.
  if (/^[a-z]:(?![\\/]|$)/i.test(input) || input.replace(/^[a-z]:/i, '').includes(':')) throw odd();
  for (const name of input.split(/[\\/]+/)) {
    if (DEVICE.test(name.trim()) || (/[. ]$/.test(name) && !/^\.\.?$/.test(name))) throw odd();
  }
}

export function isInside(parent: string, child: string, windows = WINDOWS): boolean {
  const rules = windows ? path.win32 : path.posix;
  const between = rules.relative(parent, child);
  return between === '' || (!/^\.\.(?:[\\/]|$)/.test(between) && !rules.isAbsolute(between));
}

/** The place a path really leads to, also when its last part does not exist yet. */
export async function realPathOf(target: string): Promise<string> {
  try {
    return await realpath(target);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
    // A link that leads nowhere: writing to it would create what it points to.
    if (await exists(target)) {
      throw new AppError('forbidden', `${target} è un collegamento che non porta a nulla`);
    }
    const parent = path.dirname(target);
    if (parent === target) throw error;
    return path.join(await realPathOf(parent), path.basename(target));
  }
}

export const exists = (target: string): Promise<boolean> =>
  lstat(target).then(
    () => true,
    () => false,
  );

/** Places that hold the system, the programs, or everything a person has. */
export function tooWide(
  folder: string,
  { policy }: Places,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const system = (
    WINDOWS
      ? [
          env.SystemRoot,
          env.ProgramFiles,
          env['ProgramFiles(x86)'],
          env.ProgramData,
          env.APPDATA,
          env.LOCALAPPDATA,
        ]
      : ['/etc', '/usr', '/bin', '/sbin', '/var/lib', '/boot', '/dev', '/proc', '/sys']
  ).filter((place) => place !== undefined);
  const profile = env.USERPROFILE ?? homedir();
  const profiles = path.dirname(profile);
  const program = path.dirname(policy);
  return (
    [...system, profile, profiles, program].some((place) => isInside(folder, place)) ||
    [...system, program].some((place) => isInside(place, folder)) ||
    path.dirname(folder) === profiles
  );
}

const same = (one: string, other: string) =>
  WINDOWS ? one.toLowerCase() === other.toLowerCase() : one === other;

export interface Resolved {
  /** Without links along the way. */
  path: string;
  folder: ComputerFolder;
}

/** Turns what JARVIS writes into a path of this computer, only inside the authorised folders. */
export class Folders {
  constructor(private readonly policy: () => Policy) {}

  all(): ComputerFolder[] {
    return this.policy().folders;
  }

  async resolve(input: string, purpose: 'read' | 'write'): Promise<Resolved> {
    const wanted = input.trim();
    checkPath(wanted);
    if (this.all().length === 0) {
      throw new AppError(
        'forbidden',
        'Su questo computer non è ancora autorizzata nessuna cartella: si aggiunge con "jarvis-computer folders add"',
      );
    }
    const target = path.isAbsolute(wanted) ? path.normalize(wanted) : await this.find(wanted);
    const resolved = await this.contain(target, input);
    if (purpose === 'read') return resolved;
    if (!this.policy().operations.write) {
      throw new AppError('forbidden', 'Su questo computer la modifica dei file è spenta');
    }
    if (resolved.folder.access !== 'write') {
      throw new AppError('forbidden', `${resolved.folder.path} si può solo leggere`);
    }
    return resolved;
  }

  /** The innermost authorised folder that holds a path, links included. */
  async contain(target: string, shown = target): Promise<Resolved> {
    const real = await realPathOf(target);
    let best: { folder: ComputerFolder; root: string } | null = null;
    for (const folder of this.all()) {
      const root = await realpath(folder.path).catch(() => null);
      if (!root || !isInside(root, real)) continue;
      if (!best || root.length > best.root.length) best = { folder, root };
    }
    if (best) return { path: real, folder: best.folder };
    throw new AppError(
      'forbidden',
      `${shown} è fuori dalle cartelle autorizzate: ${this.all()
        .map((folder) => folder.path)
        .join(', ')}`,
    );
  }

  /** `negozio/src/cart.ts` is looked for in every folder, which can also be named itself. */
  private async find(input: string): Promise<string> {
    const [first = '', ...rest] = path.normalize(input).split(path.sep);
    const places = this.all().flatMap((folder) => [
      path.join(folder.path, input),
      ...(same(path.basename(folder.path), first) ? [path.join(folder.path, ...rest)] : []),
    ]);
    const found: string[] = [];
    for (const place of places) if (await exists(place)) found.push(place);
    if (found.length > 1) {
      throw new AppError('validation_error', `Indica quale intendi tra ${found.join(' e ')}`);
    }
    if (found[0]) return found[0];
    // Something new: beside what its first part names, or in the first folder where one can write.
    if (rest.length > 0) {
      for (const folder of this.all()) {
        if (same(path.basename(folder.path), first)) return path.join(folder.path, ...rest);
        if (await exists(path.join(folder.path, first))) return path.join(folder.path, input);
      }
    }
    const { path: base } = this.default();
    return path.join(base, input);
  }

  /** Where new projects are born. */
  default(): ComputerFolder {
    const all = this.all();
    return all.find((folder) => folder.access === 'write') ?? (all[0] as ComputerFolder);
  }
}
