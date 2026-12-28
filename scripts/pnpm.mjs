// Runs the version of pnpm that this repository asks for, also where nobody has installed it.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('..', import.meta.url));
const windows = process.platform === 'win32';

/** Whoever installs JARVIS with its own programs says where its pnpm is. */
function findPnpm() {
  if (process.env.JARVIS_PNPM) return [process.execPath, process.env.JARVIS_PNPM];
  const { packageManager } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const { stdout } = spawnSync('pnpm', ['--version'], {
    cwd: root,
    encoding: 'utf8',
    shell: windows,
  });
  return `pnpm@${stdout?.trim()}` === packageManager ? ['pnpm'] : ['npx', '--yes', packageManager];
}

let pnpm = null;

/** Null when it has gone well, otherwise all that it has written. */
export function runPnpm(args, { cwd = root } = {}) {
  pnpm ??= findPnpm();
  const [command, ...first] = pnpm;
  const { status, stdout, stderr, error } = spawnSync(command, [...first, ...args], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    // On Windows pnpm and npx are not programs, but files of commands.
    shell: windows && command !== process.execPath,
    env: { ...process.env, CI: '1', EXPO_NO_TELEMETRY: '1' },
  });
  return status === 0 ? null : `${stdout ?? ''}\n${stderr ?? ''}\n${error ?? ''}`.trim();
}
