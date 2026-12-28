import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ComputerPrograms } from '@jarvis/types';
import { WINDOWS, type Places } from './places';
import type { Policy } from './policy';
import { capture, childEnvironment } from './processes';
import { findProgram, findShell } from './shell';

const VERSION_MS = 15_000;
/** Programs are not installed every minute. */
const KEPT_MS = 5 * 60_000;
/** Who has just signed in expects it to be noticed. */
const KEPT_WHILE_NOT_READY_MS = 20_000;

/** How to start Claude Code. Its installer puts it in the profile of the account. */
export function claudeCommand(policy: Policy): readonly string[] | null {
  if (policy.claude) return findProgram(policy.claude.slice(0, 1)) ? policy.claude : null;
  const program = findProgram(
    WINDOWS
      ? [path.join(os.homedir(), '.local', 'bin', 'claude.exe'), 'claude.exe']
      : ['claude', path.join(os.homedir(), '.local', 'bin', 'claude')],
  );
  return program ? [program] : null;
}

/** What only Claude Code needs to know. */
export function claudeVariables({ claudeFolder }: Policy): Record<string, string> {
  const git = WINDOWS ? findProgram(['git.exe']) : null;
  const bash = git && path.join(path.dirname(git), '..', 'bin', 'bash.exe');
  return {
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    // The one that came with JARVIS is updated together with JARVIS.
    ...(claudeFolder ? { CLAUDE_CONFIG_DIR: claudeFolder, DISABLE_UPDATES: '1' } : {}),
    ...(bash && existsSync(bash) ? { CLAUDE_CODE_GIT_BASH_PATH: bash } : {}),
  };
}

/** What came with JARVIS is used where the computer does not have its own. */
export function useWhatCameWithJarvis(
  { path: folders }: Policy,
  env: NodeJS.ProcessEnv = process.env,
): void {
  env.PATH = [env.PATH, ...folders].filter(Boolean).join(path.delimiter);
}

/** The account of JARVIS has no name for Git, and works in folders that belong to others. */
export function useGitSettings({ git }: Places, env: NodeJS.ProcessEnv = process.env): void {
  if (existsSync(git)) env.GIT_CONFIG_GLOBAL ??= git;
}

async function ask(
  command: readonly string[] | null,
  args: string[],
  variables: Record<string, string> = {},
) {
  const [program, ...before] = command ?? [];
  if (!program) return null;
  return capture({
    program,
    args: [...before, ...args],
    cwd: os.tmpdir(),
    env: childEnvironment(variables),
    timeoutMs: VERSION_MS,
  }).catch(() => null);
}

async function versionOf(command: readonly string[] | null, args = ['--version']) {
  const answer = await ask(command, args);
  return answer?.code === 0 ? (/\d+(?:\.\d+)+/.exec(answer.output)?.[0] ?? null) : null;
}

const found = (...names: string[]) => {
  const program = findProgram(WINDOWS ? names.map((name) => `${name}.exe`) : names);
  return program ? [program] : null;
};

/** The programs JARVIS can use here, asked to themselves. */
export class Programs {
  private known: { programs: ComputerPrograms; until: number; claude: string } | null = null;

  constructor(private readonly policy: () => Policy) {}

  async list(): Promise<ComputerPrograms> {
    const policy = this.policy();
    const claude = claudeCommand(policy);
    const variables = claudeVariables(policy);
    const key = JSON.stringify([claude, variables]);
    if (this.known && this.known.until > Date.now() && this.known.claude === key) {
      return this.known.programs;
    }
    const shell = findShell();
    const [shellVersion, git, claudeVersion, access, node, python, dotnet] = await Promise.all([
      shell.kind === 'powershell'
        ? versionOf(
            [shell.program],
            ['-NoLogo', '-NoProfile', '-Command', '$PSVersionTable.PSVersion.ToString()'],
          )
        : null,
      versionOf(found('git')),
      versionOf(claude),
      ask(claude, ['auth', 'status'], variables),
      versionOf(found('node')),
      versionOf(found('python', 'python3')),
      versionOf(found('dotnet')),
    ]);
    const programs: ComputerPrograms = {
      shell:
        shell.kind === 'powershell'
          ? `PowerShell ${shellVersion ?? ''}`.trim()
          : path.basename(shell.program),
      git,
      claude: claudeVersion,
      claudeReady: claudeVersion !== null && access?.code === 0,
      node,
      python,
      dotnet,
    };
    const kept = programs.claude && !programs.claudeReady ? KEPT_WHILE_NOT_READY_MS : KEPT_MS;
    this.known = { programs, until: Date.now() + kept, claude: key };
    return programs;
  }

  /** After Claude Code has said that its access is not valid. */
  forget(): void {
    this.known = null;
  }
}
