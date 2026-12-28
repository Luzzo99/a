import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { WINDOWS } from './places';
import { childEnvironment, launch, LineReader } from './processes';

export interface Shell {
  kind: 'powershell' | 'posix';
  program: string;
}

/** The first of these programs that is on the computer. */
export function findProgram(names: readonly string[], env = process.env): string | null {
  for (const name of names) {
    if (path.isAbsolute(name)) {
      if (existsSync(name)) return name;
      continue;
    }
    for (const folder of (env.PATH ?? env.Path ?? '').split(path.delimiter)) {
      const full = path.join(folder, name);
      if (folder && path.isAbsolute(folder) && existsSync(full)) return full;
    }
  }
  return null;
}

export function findShell(env = process.env): Shell {
  if (!WINDOWS) {
    const wanted = env.JARVIS_COMPUTER_SHELL;
    const program = findProgram(wanted ? [wanted] : ['bash', 'sh'], env) ?? '/bin/sh';
    return { kind: /pwsh/.test(program) ? 'powershell' : 'posix', program };
  }
  const modern = findProgram(
    [path.join(env.ProgramFiles ?? 'C:\\Program Files', 'PowerShell', '7', 'pwsh.exe'), 'pwsh.exe'],
    env,
  );
  const root = env.SystemRoot ?? 'C:\\Windows';
  return {
    kind: 'powershell',
    program: modern ?? path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
  };
}

/** Letters are read and written as UTF-8, and the last command decides how the script ends. */
const POWERSHELL_BEFORE = `$ProgressPreference = 'SilentlyContinue'
try { $OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false) } catch { }
`;
const POWERSHELL_AFTER = `
if (-not $?) { if ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 } }
`;

export interface ShellRun {
  shell: Shell;
  command: string;
  folder: string;
  /** Where the command is written for the time it takes. */
  scripts: string;
  signal: AbortSignal;
  onOutput: (text: string) => void;
}

/** Runs a command line. Nobody can answer it, so whatever asks a question ends at once. */
export async function runCommand(run: ShellRun): Promise<number | null> {
  const { shell, command, folder, scripts, signal, onOutput } = run;
  const powershell = shell.kind === 'powershell';
  await mkdir(scripts, { recursive: true });
  const script = path.join(scripts, `${randomUUID()}${powershell ? '.ps1' : '.sh'}`);
  await writeFile(
    script,
    // The mark tells Windows PowerShell that the file is UTF-8.
    powershell ? `\uFEFF${POWERSHELL_BEFORE}${command}${POWERSHELL_AFTER}` : `${command}\n`,
    { mode: 0o600 },
  );
  const lines = new LineReader(onOutput);
  const errors = new LineReader(onOutput);
  try {
    return await launch({
      program: shell.program,
      args: powershell
        ? [
            '-NoLogo',
            '-NoProfile',
            '-NonInteractive',
            '-ExecutionPolicy',
            'Bypass',
            '-File',
            script,
          ]
        : [script],
      cwd: folder,
      env: childEnvironment(),
      signal,
      onOutput: (text) => lines.push(text),
      onError: (text) => errors.push(text),
    });
  } finally {
    lines.end();
    errors.end();
    await rm(script, { force: true });
  }
}
