import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { exists } from '../src/folders';
import { childEnvironment, LineReader, readable } from '../src/processes';
import { findShell, runCommand } from '../src/shell';
import { command, pause, until, Workspace } from './support/workspace';

interface Run {
  code: number | null;
  output: string;
}

async function run(
  computer: Workspace,
  text: string,
  signal = new AbortController().signal,
): Promise<Run> {
  let output = '';
  const code = await runCommand({
    shell: findShell(),
    command: text,
    folder: computer.projects,
    scripts: path.join(computer.state, 'comandi'),
    signal,
    onOutput: (written) => (output += written),
  });
  return { code, output };
}

describe('commands', () => {
  it('runs in the folder it is given, and tells what is written and how it ends', async () => {
    const computer = await Workspace.create();
    const { code, output } = await run(computer, command('(Get-Location).Path', 'pwd'));
    expect(output.trim()).toBe(computer.projects);
    expect(code).toBe(0);
    expect((await run(computer, command('cmd /c exit 7', 'exit 7'))).code).toBe(7);
  });

  it('keeps every letter, also from the programs it calls', async () => {
    const computer = await Workspace.create();
    const script = "process.stdout.write('così è però 日本 €\\n')";
    const { output } = await run(
      computer,
      `${command('Write-Output', 'echo')} 'perché no? ✓'\n${command('&', '')} "${process.execPath}" -e "${script}"`,
    );
    expect(output).toBe('perché no? ✓\ncosì è però 日本 €\n');
  });

  it('ends like its last command', async () => {
    const computer = await Workspace.create();
    const missing = command('Get-Item assente.txt', 'cat assente.txt');
    const failed = await run(computer, missing);
    expect(failed.code).toBe(1);
    expect(failed.output).toContain('assente.txt');
    const node = `${command('&', '')} "${process.execPath}"`;
    expect((await run(computer, `${node} -e "process.exit(3)"`)).code).toBe(3);
    expect((await run(computer, `${missing}\n${node} -e "1"`)).code).toBe(0);
  });

  it('does not wait for somebody to answer', async () => {
    const computer = await Workspace.create();
    const { output } = await run(
      computer,
      command(
        "try { $nome = Read-Host 'Nome' } catch { }\n'fine'",
        "read -r -p 'Nome' nome\necho fine",
      ),
    );
    expect(output).toContain('fine');
  });

  it('gives no key to what it runs', async () => {
    const computer = await Workspace.create();
    vi.stubEnv('ANTHROPIC_API_KEY', 'segreto-1');
    vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'segreto-2');
    vi.stubEnv('GITHUB_TOKEN', 'segreto-3');
    vi.stubEnv('DB_PASSWORD', 'segreto-4');
    vi.stubEnv('NEGOZIO', 'visibile');
    const { output } = await run(
      computer,
      command('Get-ChildItem env: | ForEach-Object { $_.Value }', 'env'),
    );
    expect(output).toContain('visibile');
    expect(output).not.toContain('segreto');
    vi.unstubAllEnvs();
  });

  it('leaves nothing of the command behind', async () => {
    const computer = await Workspace.create();
    const self = command('$PSCommandPath', 'echo "$0"');
    const { output } = await run(computer, self);
    expect(output).toContain(path.join(computer.state, 'comandi'));
    expect(await exists(output.trim())).toBe(false);
  });

  it('stops everything it has started', async () => {
    const computer = await Workspace.create();
    const trace = await computer.write('battito.txt', '');
    await computer.write(
      'battito.mjs',
      `import { appendFileSync } from 'node:fs';
       setInterval(() => appendFileSync(${JSON.stringify(trace)}, '.'), 20);`,
    );
    await computer.write(
      'padre.mjs',
      `import { spawn } from 'node:child_process';
       spawn(process.execPath, ['battito.mjs'], { stdio: 'inherit' });
       setInterval(() => {}, 1000);`,
    );
    const stopping = new AbortController();
    const running = run(
      computer,
      `${command('&', '')} "${process.execPath}" padre.mjs`,
      stopping.signal,
    );
    const ended = expect(running).rejects.toThrow('basta');
    const size = async () => (await stat(trace)).size;
    await until(async () => (await size()) > 3);
    stopping.abort(new Error('basta'));
    await ended;
    await pause(300);
    const after = await size();
    await pause(300);
    expect(await size()).toBe(after);
  });

  it('does not wait for what a command leaves on', async () => {
    const computer = await Workspace.create();
    const started = Date.now();
    const { code, output } = await run(
      computer,
      command(
        `Start-Process -NoNewWindow "${process.execPath}" '-e "setTimeout(() => {}, 15000)"'\n'fatto'`,
        `"${process.execPath}" -e "setTimeout(() => {}, 15000)" &\necho fatto`,
      ),
    );
    expect(code).toBe(0);
    expect(output).toContain('fatto');
    expect(Date.now() - started).toBeLessThan(12_000);
  });
});

describe('what is written for a terminal', () => {
  it('loses colours and progress bars', () => {
    expect(readable('\u001b[31mErrore\u001b[0m\r\n 10%\r 50%\r100%\nfine\u0007')).toBe(
      'Errore\n100%\nfine',
    );
  });

  it('arrives in whole lines, however it is cut', () => {
    const lines: string[] = [];
    const reader = new LineReader((text) => lines.push(text));
    for (const part of ['\u001b[3', '1mros', 'so\u001b[0m\nse', 'conda\n', 'ultima']) {
      reader.push(part);
    }
    reader.end();
    expect(lines).toEqual(['rosso\n', 'seconda\n', 'ultima']);
  });

  it('does not keep waiting for the end of a line that never ends', () => {
    let written = '';
    const reader = new LineReader((text) => (written += text));
    reader.push('.'.repeat(20_001));
    expect(written).toHaveLength(20_001);
  });
});

it('adds its own settings for Git without touching those of the person', async () => {
  const computer = await Workspace.create();
  const env = childEnvironment();
  expect(env.GIT_CONFIG_COUNT).toBe('3');
  expect(env.GIT_TERMINAL_PROMPT).toBe('0');
  expect(await readFile(path.join(computer.root, 'gitconfig'), 'utf8')).not.toContain('safe');
});
