import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished } from 'vitest';
import { Bin } from '../../src/bin';
import { Files } from '../../src/files';
import { Folders } from '../../src/folders';
import { git, Repositories } from '../../src/git';
import { PolicyFile, type Policy } from '../../src/policy';
import { SecretFiles } from '../../src/secret-files';
import { Snapshots } from '../../src/snapshots';

export const WINDOWS = process.platform === 'win32';
/** The same thing said to PowerShell and to a Unix shell. */
export const command = (windows: string, unix: string) => (WINDOWS ? windows : unix);

const FAKE_CLAUDE = fileURLToPath(new URL('fake-claude.mjs', import.meta.url));
/** On Windows the temporary folder is among the data of the programs, which cannot be authorised. */
const BASE = WINDOWS ? os.homedir() : os.tmpdir();

type Changes = Partial<Omit<Policy, 'operations' | 'limits'>> & {
  operations?: Partial<Policy['operations']>;
  limits?: Partial<Policy['limits']>;
};

/** A computer of its own for a test, with one authorised folder. It disappears with the test. */
export class Workspace {
  readonly rules: PolicyFile;
  readonly folders: Folders;
  readonly secrets: SecretFiles;
  readonly bin: Bin;
  readonly files: Files;
  readonly repositories: Repositories;
  readonly snapshots: Snapshots;
  /** The moment that the bin and the copies believe it is. */
  now = new Date('2026-12-28T10:00:00Z');

  private constructor(
    readonly root: string,
    /** Where people work: the authorised folder. */
    readonly projects: string,
  ) {
    this.rules = new PolicyFile(path.join(this.home, 'policy.json'));
    const policy = () => this.rules.read();
    const now = () => this.now;
    this.folders = new Folders(policy);
    this.secrets = new SecretFiles(() => policy().secretFiles);
    this.bin = new Bin(path.join(this.home, 'state', 'cestino'), now);
    this.files = new Files(this.folders, this.secrets, this.bin);
    this.repositories = new Repositories(this.folders, this.secrets, policy);
    this.snapshots = new Snapshots(path.join(this.home, 'state', 'copie'), now);
  }

  get home(): string {
    return path.join(this.root, 'jarvis');
  }
  get state(): string {
    return path.join(this.home, 'state');
  }

  static async create(changes: Changes = {}): Promise<Workspace> {
    const root = await realpath(await mkdtemp(path.join(BASE, 'jarvis-computer-')));
    onTestFinished(() => rm(root, { recursive: true, force: true, maxRetries: 10 }));
    const projects = path.join(root, 'Progetti');
    await mkdir(projects);
    const workspace = new Workspace(root, projects);
    workspace.allow({ folders: [{ path: projects, access: 'write' }], ...changes });
    // Who works here has a name for Git, and none of the settings of whoever runs the tests.
    const settings = path.join(root, 'gitconfig');
    await writeFile(settings, '[user]\n  name = Prova\n  email = prova@example.com\n');
    process.env.GIT_CONFIG_GLOBAL = settings;
    process.env.GIT_CONFIG_NOSYSTEM = '1';
    return workspace;
  }

  allow({ operations, limits, ...changes }: Changes): void {
    this.rules.change((policy) => ({
      ...policy,
      claude: [process.execPath, FAKE_CLAUDE],
      ...changes,
      operations: { ...policy.operations, ...operations },
      limits: { ...policy.limits, ...limits },
    }));
  }

  path(...parts: string[]): string {
    return path.join(this.projects, ...parts.flatMap((part) => part.split('/')));
  }

  async write(name: string, content: string | Buffer): Promise<string> {
    const file = this.path(name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
    return file;
  }

  read(name: string): Promise<string> {
    return readFile(this.path(name), 'utf8');
  }

  git(folder: string, ...args: string[]): Promise<string> {
    return git({ folder: this.path(folder), args });
  }

  /** A project under Git, with one commit. */
  async repository(name = 'negozio', files: Record<string, string> = { 'cart.ts': 'uno\n' }) {
    await mkdir(this.path(name), { recursive: true });
    await this.git(name, 'init', '--quiet', '--initial-branch=main');
    for (const [file, text] of Object.entries(files)) await this.write(`${name}/${file}`, text);
    await this.git(name, 'add', '--all');
    await this.git(name, 'commit', '--quiet', '--message', 'Primo');
    return this.path(name);
  }
}

/** The message of what goes wrong. */
export async function failure(attempt: Promise<unknown>): Promise<string> {
  try {
    await attempt;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('It was expected to fail');
}

export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits until something becomes true, or gives up. */
export async function until<T>(
  look: () => T | Promise<T>,
  { timeoutMs = 15_000 } = {},
): Promise<NonNullable<Exclude<T, false>>> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = await look();
    if (found) return found as NonNullable<Exclude<T, false>>;
    if (Date.now() > deadline) throw new Error('It never happened');
    await pause(20);
  }
}

/** The program in one file, as it is on a PC. */
export const PROGRAM = fileURLToPath(new URL('../../dist/jarvis-computer.mjs', import.meta.url));
