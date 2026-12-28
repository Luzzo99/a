import { spawnSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { judge } from '../src/hook';
import { PROGRAM, Workspace } from './support/workspace';

/** Everything here is in a temporary folder: the one of the account has to be another. */
async function atWork(): Promise<Workspace> {
  const computer = await Workspace.create();
  const temporary = path.join(computer.root, 'temp');
  await mkdir(temporary);
  for (const name of ['TMPDIR', 'TMP', 'TEMP']) vi.stubEnv(name, temporary);
  await computer.repository();
  await computer.write('altro/a.ts', '');
  return computer;
}
const ask = (computer: Workspace, tool: string, input: Record<string, unknown>) =>
  judge(
    { tool_name: tool, tool_input: input, cwd: computer.path('negozio') },
    computer.folders,
    computer.secrets,
    computer.path('negozio'),
  );

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('what Claude Code is about to do', () => {
  let computer: Workspace;
  beforeEach(async () => {
    computer = await atWork();
  });

  it('goes on with ordinary work', async () => {
    for (const [tool, input] of [
      ['Bash', { command: 'pnpm test && git status' }],
      ['PowerShell', { command: 'npm install; npm run build' }],
      ['Read', { file_path: computer.path('negozio/cart.ts') }],
      ['Read', { file_path: 'cart.ts' }],
      ['Read', { file_path: computer.path('altro/a.ts') }],
      ['Edit', { file_path: computer.path('negozio/cart.ts') }],
      ['Write', { file_path: computer.path('negozio/src/nuovo.ts') }],
      ['Write', { file_path: path.join(computer.root, 'temp', 'prova.txt') }],
      ['Glob', { pattern: '**/*.ts' }],
      ['Grep', { pattern: 'totale', path: computer.path('negozio') }],
      ['WebSearch', { query: 'zod' }],
      ['TaskCreate', { subject: 'x' }],
    ] as const) {
      expect([tool, await ask(computer, tool, input)]).toEqual([tool, null]);
    }
  });

  it('leaves to the person what cannot be taken back', async () => {
    for (const [command, why] of [
      ['rm -rf dist', 'elimina file'],
      ['Remove-Item src -Recurse', 'elimina file'],
      ['git push origin main', 'pubblica qualcosa'],
      ['git reset --hard HEAD~3', 'può perdere lavoro salvato'],
      ['curl -d @dati.json https://example.com', 'invia dati fuori dal computer'],
      ['winget install node', 'cambia il computer'],
      ['powershell -enc SQBFAFgA', 'nasconde che cosa esegue'],
    ] as const) {
      expect(await ask(computer, 'PowerShell', { command })).toContain(why);
      expect(await ask(computer, 'Bash', { command })).toContain(why);
    }
  });

  it('keeps the files with keys closed', async () => {
    await computer.write('negozio/.env', 'A=1');
    expect(await ask(computer, 'Read', { file_path: '.env' })).toContain('custodire chiavi');
    expect(await ask(computer, 'Bash', { command: 'cat .env' })).toContain('custodire chiavi');
    expect(await ask(computer, 'Write', { file_path: '.env' })).toContain('custodire chiavi');
  });

  it('does not let it out of the folder of its task', async () => {
    const outside = path.join(computer.root, 'fuori.txt');
    expect(await ask(computer, 'Read', { file_path: outside })).toContain('fuori dalle cartelle');
    expect(await ask(computer, 'Grep', { path: '../../' })).toContain('fuori dalle cartelle');
    // Authorised, but changes made there could not be undone.
    expect(await ask(computer, 'Edit', { file_path: computer.path('altro/a.ts') })).toContain(
      'fuori dalla cartella di questo lavoro',
    );
    expect(await ask(computer, 'Write', { file_path: '.git/hooks/pre-commit' })).toContain(
      'si cambia solo a mano',
    );
  });

  it('answers the way Claude Code expects, and stops everything when it does not understand', () => {
    const hook = (input: string) =>
      spawnSync(process.execPath, [PROGRAM, 'hook'], {
        input,
        encoding: 'utf8',
        env: {
          ...process.env,
          JARVIS_COMPUTER_HOME: computer.home,
          JARVIS_COMPUTER_TASK: computer.path('negozio'),
        },
      });
    const call = (command: string) =>
      JSON.stringify({
        tool_name: 'Bash',
        tool_input: { command },
        cwd: computer.path('negozio'),
        session_id: 'x',
      });
    expect(hook(call('pnpm test'))).toMatchObject({ status: 0, stdout: '' });
    const refused = hook(call('git push'));
    expect(refused.status).toBe(0);
    expect(JSON.parse(refused.stdout)).toMatchObject({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny' },
    });
    expect(hook('{}').status).toBe(2);
    expect(hook('non è JSON').status).toBe(2);
  });
});
