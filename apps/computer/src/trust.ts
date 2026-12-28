import os from 'node:os';
import { gitProgram } from './git';
import { capture } from './processes';

const TIMEOUT_MS = 10_000;

/**
 * What JARVIS creates belongs to its account, and Git refuses to work in what belongs to others. So
 * the settings of the person, who has chosen this folder, say that the projects inside are fine.
 */
export async function trustProjects(folder: string, trusted: boolean): Promise<void> {
  const config = (...args: string[]) =>
    capture({
      program: gitProgram(),
      args: ['config', '--global', ...args],
      cwd: os.tmpdir(),
      env: process.env,
      timeoutMs: TIMEOUT_MS,
    });
  const projects = `${folder.replaceAll('\\', '/').replace(/\/$/, '')}/*`;
  const { output } = await config('--get-all', 'safe.directory');
  if (output.split(/\r?\n/).includes(projects) === trusted) return;
  await (trusted
    ? config('--add', 'safe.directory', projects)
    : config('--fixed-value', '--unset-all', 'safe.directory', projects));
}
