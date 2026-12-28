import { execFile } from 'node:child_process';
import path from 'node:path';
import type { ComputerFolder } from '@jarvis/types';
import { isInside } from './folders';
import { WINDOWS } from './places';
import { invalid } from './problems';

/** What the account of JARVIS may do in a folder of the person, and in what is inside. */
const RIGHTS = { read: '(OI)(CI)RX', write: '(OI)(CI)M' };
/** To arrive at a folder through another one: whether it exists, and not what is in it. */
const PASSAGE = '(RA,REA,RC,S,X)';

const icacls = (...args: string[]) =>
  new Promise<void>((resolve, reject) => {
    const program = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe');
    execFile(program, [...args, '/Q'], { windowsHide: true }, (error, stdout, stderr) => {
      if (!error) return resolve();
      const [reason = ''] = `${stderr}\n${stdout}`.trim().split(/\r?\n/);
      reject(
        invalid(
          `Windows non ha cambiato i permessi: apri il terminale come amministratore (${reason})`,
        ),
      );
    });
  });

/** The folders that lead to one, except those that everybody can already cross. */
export function leadingTo(folder: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const names = path.win32;
  const everybodys = [names.parse(folder).root, names.join(env.SystemDrive ?? 'C:', 'Users')];
  const found: string[] = [];
  let parent = names.dirname(folder);
  while (!everybodys.some((place) => isInside(parent, place, true))) {
    found.push(parent);
    parent = names.dirname(parent);
  }
  return found;
}

const isOne = (folder: string, folders: readonly ComputerFolder[]) =>
  folders.some((other) => isInside(other.path, folder) && isInside(folder, other.path));

/**
 * The rules of the program are not enough: Windows itself lets the account in only here. `folders`
 * are all those authorised, this one included.
 */
export async function letIn(
  account: string | null,
  { path: folder, access }: ComputerFolder,
  folders: readonly ComputerFolder[],
): Promise<void> {
  if (!WINDOWS || !account) return;
  await icacls(folder, '/remove:g', account);
  await icacls(folder, '/grant', `${account}:${RIGHTS[access]}`);
  for (const parent of leadingTo(folder)) {
    if (!isOne(parent, folders)) await icacls(parent, '/grant', `${account}:${PASSAGE}`);
  }
}

/** `folders` are those that stay authorised. */
export async function keepOut(
  account: string | null,
  folder: string,
  folders: readonly ComputerFolder[],
): Promise<void> {
  if (!WINDOWS || !account) return;
  for (const place of [folder, ...leadingTo(folder)]) {
    if (isOne(place, folders)) continue;
    await icacls(place, '/remove:g', account);
    if (folders.some((other) => isInside(place, other.path))) {
      await icacls(place, '/grant', `${account}:${PASSAGE}`);
    }
  }
}
