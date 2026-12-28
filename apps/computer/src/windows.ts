import { execFile } from 'node:child_process';
import path from 'node:path';
import { WINDOWS } from './places';
import { invalid } from './problems';

/** What the account of JARVIS may do in a folder of the person, and in what is inside. */
const RIGHTS = { read: '(OI)(CI)RX', write: '(OI)(CI)M' };

const icacls = (args: string[]) =>
  new Promise<void>((resolve, reject) => {
    const program = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe');
    execFile(program, args, { windowsHide: true }, (error) => {
      if (error) {
        reject(
          invalid(
            'Windows non ha cambiato i permessi della cartella: apri il terminale come amministratore',
          ),
        );
      } else resolve();
    });
  });

/** The rules of the program are not enough: Windows itself lets the account in only here. */
export async function letIn(account: string | null, folder: string, access: 'read' | 'write') {
  if (!WINDOWS || !account) return;
  await keepOut(account, folder);
  await icacls([folder, '/grant', `${account}:${RIGHTS[access]}`, '/Q']);
}

export async function keepOut(account: string | null, folder: string): Promise<void> {
  if (!WINDOWS || !account) return;
  await icacls([folder, '/remove:g', account, '/Q']);
}
